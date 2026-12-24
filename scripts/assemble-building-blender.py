"""Headless Blender 4.0.2 modular quad building assembler & multi-LOD GLB exporter.

Assembles a Meshy T3 quad-topology Palace Core FBX into a clean editable quad .blend
with modular Core, Courtyard, SnowCore, and SnowCourtyard collections, renders Cycles CPU
QA contact sheets, and exports a triangulated 3-LOD GLB for @gltf-transform WebP packing.
"""

import argparse
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector, Matrix


def slug_to_prefix(slug):
    return "".join(part.capitalize() for part in slug.replace("_", "-").split("-") if part)


def parse_footprint_arg(raw):
    if not raw:
        return None
    parts = [p.strip() for p in raw.split(",")]
    if len(parts) != 2:
        raise ValueError(f"Invalid --footprint '{raw}': expected 'W,D'")
    w, d = float(parts[0]), float(parts[1])
    if w <= 0 or d <= 0:
        raise ValueError(f"Invalid --footprint '{raw}': values must be positive")
    return (w, d)


def parse_lod_budgets_arg(raw):
    if not raw:
        return None
    parts = [p.strip() for p in raw.split(",")]
    if len(parts) != 3:
        raise ValueError(f"Invalid --lod-budgets '{raw}': expected 'high,med,low'")
    vals = [int(p) for p in parts]
    if not (vals[0] > vals[1] > vals[2] > 0):
        raise ValueError(f"Invalid --lod-budgets '{raw}': require high > med > low > 0")
    return tuple(vals)


def parse_cli_args():
    argv = sys.argv
    raw = argv[argv.index("--") + 1:] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--fbx", required=True)
    parser.add_argument("--textures-dir", required=True)
    parser.add_argument("--out-blend", required=True)
    parser.add_argument("--out-glb", required=True)
    parser.add_argument("--qa-dir", required=True)
    parser.add_argument("--slug", default="main-hall")
    parser.add_argument("--yaw-deg", type=float, default=90.0)
    parser.add_argument("--plinth-width", type=float, default=3.90)
    parser.add_argument("--footprint", default=None, help="Target W,D footprint (e.g. 2.7,2.25)")
    parser.add_argument("--no-courtyard", action="store_true")
    parser.add_argument("--no-emissive", action="store_true")
    parser.add_argument("--snow-normal-z", type=float, default=0.55)
    parser.add_argument("--lod-budgets", default=None, help="Core tri budgets high,med,low")
    parser.add_argument("--samples", type=int, default=20)
    parser.add_argument("--skip-export", action="store_true")
    return parser.parse_args(raw)


def ensure_collection(name, parent=None):
    if name in bpy.data.collections:
        col = bpy.data.collections[name]
    else:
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


def compute_heightfield_normal(height, strength=2.2):
    """Convert a 2D float heightfield [0..1] into an OpenGL tangent-space normal RGBA array."""
    dx = np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)
    dy = np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)
    nx = -dx * strength
    ny = dy * strength
    nz = np.ones_like(height)
    length = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx /= length
    ny /= length
    nz /= length
    rgba = np.ones((height.shape[0], height.shape[1], 4), dtype=np.float32)
    rgba[..., 0] = nx * 0.5 + 0.5
    rgba[..., 1] = ny * 0.5 + 0.5
    rgba[..., 2] = nz * 0.5 + 0.5
    return rgba


def write_png_rgba(filepath, rgba_float):
    """Write a float32 [0..1] RGBA array (Blender bottom-up order) as a standard top-down 8-bit RGBA PNG."""
    import struct
    import zlib
    h, w, _ = rgba_float.shape
    flipped = np.flipud(np.clip(rgba_float, 0.0, 1.0))
    u8 = (flipped * 255.0 + 0.5).astype(np.uint8)
    raw = b"".join(b"\x00" + u8[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, level=6)) + chunk(b"IEND", b"")
    with open(filepath, "wb") as f:
        f.write(png)


def save_blender_image(name, rgba, filepath, colorspace="sRGB"):
    write_png_rgba(filepath, rgba)
    img = bpy.data.images.load(filepath)
    img.name = name
    img.colorspace_settings.name = colorspace
    img.pack()
    print(f"Saved & packed texture {name} ({rgba.shape[1]}x{rgba.shape[0]}, {colorspace}): mean_rgb={tuple(round(float(c), 3) for c in rgba[..., :3].mean(axis=(0, 1)))}")
    return img


def generate_courtyard_pbr_maps(tex_out_dir):
    """Generate a crisp 1024x1024 PBR texture atlas for courtyard marble, relief, carpet & stairs."""
    os.makedirs(tex_out_dir, exist_ok=True)
    size = 1024
    half = size // 2
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    u = xx / size
    v = yy / size

    # Deterministic smooth value noise using multi-frequency trig waves
    def fbm(px, py, seed=0.0):
        val = (
            0.45 * np.sin(px * 13.7 + py * 7.3 + seed)
            + 0.30 * np.cos(px * 27.1 - py * 19.3 + seed * 1.7)
            + 0.15 * np.sin(px * 53.9 + py * 41.2 - seed * 0.9)
            + 0.10 * np.cos(px * 101.3 - py * 89.7 + seed * 2.3)
        )
        return val * 0.5 + 0.5

    albedo = np.ones((size, size, 4), dtype=np.float32)
    rough = np.full((size, size), 0.72, dtype=np.float32)
    height = np.full((size, size), 0.5, dtype=np.float32)

    # Note: Blender image row 0 = UV v=0 (bottom), row size-1 = UV v=1 (top).
    # Q1 Top-Left (u in [0, 0.5], v in [0.5, 1.0]): Pale carved imperial marble flagstones
    lu = (u[:half, :half] * 2.0)
    lv = (v[half:, :half] - 0.5) * 2.0
    n1 = fbm(lu * 6.0, lv * 6.0, 1.1)
    n2 = fbm(lu * 18.0, lv * 18.0, 4.2)
    tile_x = (lu * 6.0) % 1.0
    tile_y = (lv * 6.0) % 1.0
    mortar = ((tile_x < 0.035) | (tile_x > 0.965) | (tile_y < 0.035) | (tile_y > 0.965)).astype(np.float32)
    vein = np.exp(-((np.sin(lu * 16.0 + n1 * 3.5)) ** 2) * 35.0) * 0.08
    stone_base = 0.80 + (n1 - 0.5) * 0.09 + (n2 - 0.5) * 0.04 - vein - mortar * 0.22
    albedo[half:, :half, 0] = stone_base * 0.98
    albedo[half:, :half, 1] = stone_base * 0.97
    albedo[half:, :half, 2] = stone_base * 0.95
    rough[half:, :half] = 0.62 + (1.0 - n2) * 0.14 + mortar * 0.24
    height[half:, :half] = 0.58 - mortar * 0.35 + (n2 - 0.5) * 0.08

    # Q2 Top-Right (u in [0.5, 1.0], v in [0.5, 1.0]): Carved balustrade relief & trim stone
    ru = (u[half:, half:] - 0.5) * 2.0
    rv = (v[half:, half:] - 0.5) * 2.0
    nr = fbm(ru * 8.0, rv * 8.0, 2.7)
    border = ((ru < 0.09) | (ru > 0.91) | (rv < 0.14) | (rv > 0.86)).astype(np.float32)
    inner_line = (
        ((ru > 0.15) & (ru < 0.19) & (rv > 0.20) & (rv < 0.80))
        | ((ru > 0.81) & (ru < 0.85) & (rv > 0.20) & (rv < 0.80))
        | ((rv > 0.20) & (rv < 0.26) & (ru > 0.15) & (ru < 0.85))
        | ((rv > 0.74) & (rv < 0.80) & (ru > 0.15) & (ru < 0.85))
    ).astype(np.float32)
    relief_val = 0.83 + (nr - 0.5) * 0.07 + border * 0.05 - inner_line * 0.16
    # Subtle lotus diamond motif in center
    cx = np.abs(ru - 0.5)
    cy = np.abs(rv - 0.5)
    diamond = ((cx * 1.4 + cy * 2.2 > 0.22) & (cx * 1.4 + cy * 2.2 < 0.28)).astype(np.float32)
    relief_val -= diamond * 0.12
    albedo[half:, half:, 0] = relief_val * 0.99
    albedo[half:, half:, 1] = relief_val * 0.98
    albedo[half:, half:, 2] = relief_val * 0.95
    rough[half:, half:] = 0.68 + inner_line * 0.18 + diamond * 0.15
    height[half:, half:] = 0.52 + border * 0.24 - inner_line * 0.22 - diamond * 0.16

    # Q3 Bottom-Left (u in [0, 0.5], v in [0, 0.5]): Royal crimson ceremonial carpet with gold border
    cu = u[:half, :half] * 2.0
    cv = v[:half, :half] * 2.0
    nc = fbm(cu * 30.0, cv * 30.0, 5.5)
    weave = 0.5 + 0.5 * np.sin(cu * 240.0) * np.sin(cv * 240.0)
    gold_outer = ((cu > 0.05) & (cu < 0.115)) | ((cu > 0.885) & (cu < 0.95))
    gold_inner = ((cu > 0.14) & (cu < 0.165)) | ((cu > 0.835) & (cu < 0.86))
    # Ornate subtle cross-step pattern down center
    motif = (
        (cu > 0.25) & (cu < 0.75) & (np.abs(((cv * 6.0) % 1.0) - 0.5) < 0.08)
        & (np.abs(cu - 0.5) < 0.18)
    )
    cr = 0.58 + (nc - 0.5) * 0.06 + (weave - 0.5) * 0.04
    cg = 0.095 + (nc - 0.5) * 0.02
    cb = 0.105 + (nc - 0.5) * 0.02
    is_gold = gold_outer | gold_inner
    is_motif = motif & (~is_gold)
    cr = np.where(is_gold, 0.85 + (nc - 0.5) * 0.08, np.where(is_motif, cr * 1.18 + 0.10, cr))
    cg = np.where(is_gold, 0.65 + (nc - 0.5) * 0.06, np.where(is_motif, cg * 1.6 + 0.12, cg))
    cb = np.where(is_gold, 0.22 + (nc - 0.5) * 0.04, np.where(is_motif, cb * 0.9 + 0.02, cb))
    albedo[:half, :half, 0] = cr
    albedo[:half, :half, 1] = cg
    albedo[:half, :half, 2] = cb
    rough[:half, :half] = np.where(is_gold, 0.45, 0.88 + weave * 0.06)
    height[:half, :half] = np.where(is_gold, 0.64, 0.50 + weave * 0.05)

    # Q4 Bottom-Right (u in [0.5, 1.0], v in [0, 0.5]): Weathered pale granite steps & dark curb trim
    su = (u[:half, half:] - 0.5) * 2.0
    sv = v[:half, half:] * 2.0
    ns = fbm(su * 10.0, sv * 10.0, 9.1)
    ns2 = fbm(su * 36.0, sv * 36.0, 12.4)
    # Dark granite plinth skirt band along lower edge v < 0.25 of Q4
    dark_band = (sv < 0.28).astype(np.float32)
    step_base = (0.74 + (ns - 0.5) * 0.08 + (ns2 - 0.5) * 0.04) * (1.0 - dark_band * 0.34)
    albedo[:half, half:, 0] = step_base * 0.97
    albedo[:half, half:, 1] = step_base * 0.97
    albedo[:half, half:, 2] = step_base * 0.96
    rough[:half, half:] = 0.72 + (1.0 - ns) * 0.14
    height[:half, half:] = 0.52 + (ns2 - 0.5) * 0.12 - dark_band * 0.08

    rough_rgba = np.ones((size, size, 4), dtype=np.float32)
    rough_rgba[..., 0] = rough
    rough_rgba[..., 1] = rough
    rough_rgba[..., 2] = rough
    normal_rgba = compute_heightfield_normal(height, strength=3.0)

    img_albedo = save_blender_image(
        "courtyard_albedo", albedo, os.path.join(tex_out_dir, "courtyard_albedo.png"), "sRGB"
    )
    img_rough = save_blender_image(
        "courtyard_roughness", rough_rgba, os.path.join(tex_out_dir, "courtyard_roughness.png"), "Non-Color"
    )
    img_normal = save_blender_image(
        "courtyard_normal", normal_rgba, os.path.join(tex_out_dir, "courtyard_normal.png"), "Non-Color"
    )
    return img_albedo, img_rough, img_normal


def generate_snow_pbr_maps(tex_out_dir):
    """Generate crisp 1024x1024 winter snow PBR maps with subtle ice-blue hollows & sparkle."""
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

    rng = np.random.default_rng(42)
    sparkle = rng.random((size, size)).astype(np.float32)
    glint = (sparkle > 0.992).astype(np.float32)

    albedo = np.ones((size, size, 4), dtype=np.float32)
    albedo[..., 0] = 0.76 + drift * 0.14
    albedo[..., 1] = 0.83 + drift * 0.10
    albedo[..., 2] = 0.91 + drift * 0.06

    rough = np.clip(0.76 - drift * 0.16 - glint * 0.42, 0.22, 0.85)
    rough_rgba = np.ones((size, size, 4), dtype=np.float32)
    rough_rgba[..., 0] = rough
    rough_rgba[..., 1] = rough
    rough_rgba[..., 2] = rough

    normal_rgba = compute_heightfield_normal(drift, strength=1.8)

    img_albedo = save_blender_image(
        "snow_albedo", albedo, os.path.join(tex_out_dir, "snow_albedo.png"), "sRGB"
    )
    img_rough = save_blender_image(
        "snow_roughness", rough_rgba, os.path.join(tex_out_dir, "snow_roughness.png"), "Non-Color"
    )
    img_normal = save_blender_image(
        "snow_normal", normal_rgba, os.path.join(tex_out_dir, "snow_normal.png"), "Non-Color"
    )
    return img_albedo, img_rough, img_normal


def build_pbr_material(name, img_albedo, img_rough=None, img_metal=None, img_normal=None, normal_strength=0.9, spec_ior=0.45):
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
        t_col = nt.nodes.new("ShaderNodeTexImage")
        t_col.location = (-320, 260)
        t_col.image = img_albedo
        t_col.image.colorspace_settings.name = "sRGB"
        nt.links.new(t_col.outputs["Color"], bsdf.inputs["Base Color"])

    if img_metal is not None:
        t_met = nt.nodes.new("ShaderNodeTexImage")
        t_met.location = (-320, 20)
        t_met.image = img_metal
        t_met.image.colorspace_settings.name = "Non-Color"
        nt.links.new(t_met.outputs["Color"], bsdf.inputs["Metallic"])

    if img_rough is not None:
        t_rgh = nt.nodes.new("ShaderNodeTexImage")
        t_rgh.location = (-320, -220)
        t_rgh.image = img_rough
        t_rgh.image.colorspace_settings.name = "Non-Color"
        nt.links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])

    if img_normal is not None:
        t_nrm = nt.nodes.new("ShaderNodeTexImage")
        t_nrm.location = (-460, -460)
        t_nrm.image = img_normal
        t_nrm.image.colorspace_settings.name = "Non-Color"
        nrm_node = nt.nodes.new("ShaderNodeNormalMap")
        nrm_node.location = (-160, -460)
        nrm_node.inputs["Strength"].default_value = normal_strength
        nt.links.new(t_nrm.outputs["Color"], nrm_node.inputs["Color"])
        nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def build_emissive_material(name):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.62, 0.36, 0.12, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.45
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (0.98, 0.58, 0.16, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 0.72
    return mat


def import_and_normalize_core(fbx_path, textures_dir, yaw_deg, target_plinth_width, prefix="MainHall", footprint=None):
    bpy.ops.import_scene.fbx(filepath=fbx_path)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)

    if len(meshes) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.join()
        core = bpy.context.view_layer.objects.active
    else:
        core = meshes[0]

    core_name = f"{prefix}_Core"
    core.name = core_name
    core.data.name = f"{core_name}_Mesh"

    # Deterministically bake FBX import matrix (Y-up -> Z-up) + yaw rotation into mesh vertices
    bpy.context.view_layer.update()
    core.data.transform(core.matrix_world.copy())
    core.matrix_world = Matrix.Identity(4)
    core.data.transform(Matrix.Rotation(math.radians(yaw_deg), 4, "Z"))
    core.data.update()
    bpy.context.view_layer.update()

    # Measure vertices in the lower 8% height band to determine base plinth footprint
    verts = [v.co.copy() for v in core.data.vertices]
    z_min = min(v.z for v in verts)
    z_max = max(v.z for v in verts)
    height = max(z_max - z_min, 1e-4)
    plinth_band = [v for v in verts if v.z <= z_min + height * 0.08]
    if not plinth_band:
        plinth_band = verts
    px_min = min(v.x for v in plinth_band)
    px_max = max(v.x for v in plinth_band)
    py_min = min(v.y for v in plinth_band)
    py_max = max(v.y for v in plinth_band)

    if footprint is not None:
        target_w, target_d = footprint
        full_w = max(max(v.x for v in verts) - min(v.x for v in verts), 1e-3)
        full_d = max(max(v.y for v in verts) - min(v.y for v in verts), 1e-3)
        scale = min(target_w / full_w, target_d / full_d)
    else:
        plinth_w = px_max - px_min
        scale = target_plinth_width / max(plinth_w, 0.001)

    core.data.transform(Matrix.Scale(scale, 4))
    core.data.update()

    # Center horizontally on the main plinth (avoiding narrow front stair tips when wide) and ground z_min=0
    verts = [v.co.copy() for v in core.data.vertices]
    z_min = min(v.z for v in verts)
    z_max = max(v.z for v in verts)
    height = max(z_max - z_min, 1e-4)
    plinth_band = [v for v in verts if v.z <= z_min + height * 0.085]
    if not plinth_band:
        plinth_band = verts
    pb_x_span = max(max(v.x for v in plinth_band) - min(v.x for v in plinth_band), 1e-4)
    pb_cx = 0.5 * (min(v.x for v in plinth_band) + max(v.x for v in plinth_band))
    side_plinth = [v for v in plinth_band if abs(v.x - pb_cx) > pb_x_span * 0.14]
    cx = pb_cx
    cy = 0.5 * (
        (min(v.y for v in side_plinth) + max(v.y for v in side_plinth))
        if side_plinth
        else (min(v.y for v in plinth_band) + max(v.y for v in plinth_band))
    )
    core.data.transform(Matrix.Translation(Vector((-cx, -cy, -z_min))))
    core.data.update()
    bpy.context.view_layer.update()

    # Re-measure final normalized plinth metrics
    verts = [v.co.copy() for v in core.data.vertices]
    z_min = min(v.z for v in verts)
    z_max = max(v.z for v in verts)
    height = max(z_max - z_min, 1e-4)
    plinth_band = [v for v in verts if v.z <= z_min + height * 0.085]
    if not plinth_band:
        plinth_band = verts
    pb_x_span = max(max(v.x for v in plinth_band) - min(v.x for v in plinth_band), 1e-4)
    side_plinth = [v for v in plinth_band if abs(v.x) > pb_x_span * 0.14]
    if not side_plinth:
        side_plinth = plinth_band

    sx_min = min(v.x for v in side_plinth)
    sx_max = max(v.x for v in side_plinth)
    sy_min = min(v.y for v in side_plinth)
    sy_max = max(v.y for v in side_plinth)

    # Estimate plinth top Z by ray-casting downward onto the clean plinth margin
    hit_zs = []
    probe_x = max(0.05, 0.40 * (sx_max - sx_min))
    probe_y = max(0.05, 0.36 * (sy_max - sy_min))
    for sx in (-probe_x, probe_x):
        for sy in (-probe_y, 0.0, probe_y):
            ok, loc, nrm, _ = core.ray_cast(
                Vector((sx, sy, height * 0.32)), Vector((0, 0, -1)), distance=height * 0.45
            )
            if ok and nrm.z > 0.78 and height * 0.02 < loc.z < height * 0.25:
                hit_zs.append(loc.z)
    plinth_top_z = float(np.median(hit_zs)) if hit_zs else min(0.25, height * 0.09)

    metrics = {
        "x_min": sx_min,
        "x_max": sx_max,
        "y_min": sy_min,
        "y_max": sy_max,
        "stair_y_min": min(v.y for v in plinth_band),
        "plinth_top_z": plinth_top_z,
        "z_min": z_min,
        "z_max": z_max,
        "full_x_min": min(v.x for v in verts),
        "full_x_max": max(v.x for v in verts),
        "full_y_min": min(v.y for v in verts),
        "full_y_max": max(v.y for v in verts),
    }

    # Wire Meshy 7 PBR textures explicitly
    def load_tex(filename, colorspace):
        p = os.path.join(textures_dir, filename)
        if not os.path.exists(p):
            return None
        img = bpy.data.images.load(p)
        img.colorspace_settings.name = colorspace
        img.pack()
        return img

    img_base = load_tex("base_color.png", "sRGB")
    img_metal = load_tex("metallic.png", "Non-Color")
    img_rough = load_tex("roughness.png", "Non-Color")
    img_nrm = load_tex("normal.png", "Non-Color")
    mat_core = build_pbr_material(
        "Mat_Building_Core",
        img_albedo=img_base,
        img_rough=img_rough,
        img_metal=img_metal,
        img_normal=img_nrm,
        normal_strength=0.85,
        spec_ior=0.42,
    )
    core.data.materials.clear()
    core.data.materials.append(mat_core)

    # Set smooth shading on curved roof tiles while keeping crisp edges via auto-smooth
    for p in core.data.polygons:
        p.use_smooth = True
    if hasattr(core.data, "use_auto_smooth"):
        core.data.use_auto_smooth = True
        core.data.auto_smooth_angle = math.radians(48)

    stats = mesh_poly_stats(core)
    print(f"Normalized {core_name}: {stats} | metrics={ {k: round(v, 3) for k, v in metrics.items()} }")
    return core, metrics, img_base


def add_uv_box(bm, uv_layer, center, size, uv_rect):
    """Create a clean quad-only axis-aligned box with UVs mapped cleanly inside uv_rect (u0, v0, u1, v1)."""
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
            elif abs(n.y) > 0.7:
                tu = (co.x - (cx - sx * 0.5)) / max(sx, 1e-4)
                tv = (co.z - (cz - sz * 0.5)) / max(sz, 1e-4)
            else:
                tu = (co.y - (cy - sy * 0.5)) / max(sy, 1e-4)
                tv = (co.z - (cz - sz * 0.5)) / max(sz, 1e-4)
            loop[uv_layer].uv = (u0 + (u1 - u0) * max(0.0, min(1.0, tu)), v0 + (v1 - v0) * max(0.0, min(1.0, tv)))
    return faces


def add_uv_lathe(bm, uv_layer, center_xy, profile_rz, segments, uv_rect):
    """Create a clean quad-only turned ornamental urn/lantern from (radius, z) profile rings."""
    cx, cy = center_xy
    u0, v0, u1, v1 = uv_rect
    rings = []
    for r, z in profile_rz:
        ring = []
        for s in range(segments):
            ang = 2.0 * math.pi * s / segments
            v = bm.verts.new((cx + r * math.cos(ang), cy + r * math.sin(ang), z))
            ring.append(v)
        rings.append(ring)

    n_rings = len(rings)
    for ri in range(n_rings - 1):
        r0 = rings[ri]
        r1 = rings[ri + 1]
        vv0 = ri / max(1, n_rings - 1)
        vv1 = (ri + 1) / max(1, n_rings - 1)
        for s in range(segments):
            sn = (s + 1) % segments
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            uu0 = s / segments
            uu1 = (s + 1) / segments
            uvs = [(uu0, vv0), (uu1, vv0), (uu1, vv1), (uu0, vv1)]
            for loop, (tu, tv) in zip(f.loops, uvs):
                loop[uv_layer].uv = (u0 + (u1 - u0) * tu, v0 + (v1 - v0) * tv)

    # Cap top cleanly with quad fan (segments divisible by 2 -> even fan / center cap)
    top = rings[-1]
    if segments == 8:
        bm.faces.new((top[0], top[1], top[2], top[3]))
        bm.faces.new((top[3], top[4], top[5], top[0]))
        bm.faces.new((top[5], top[6], top[7], top[0]))
    elif segments == 4:
        bm.faces.new((top[0], top[1], top[2], top[3]))


def build_emissive_accents(core, metrics, prefix="MainHall"):
    """Place subtle warm amber emissive doorway glow tucked neatly inside the front portico."""
    bm = bmesh.new()
    core_w = max(0.4, metrics["x_max"] - metrics["x_min"])
    core_d = max(0.4, metrics["y_max"] - metrics["y_min"])
    height = max(0.4, metrics["z_max"] - metrics.get("z_min", 0.0))
    door_z = metrics["plinth_top_z"] + min(0.36, height * 0.16)
    ok, loc, nrm, _ = core.ray_cast(
        Vector((0.0, metrics["y_min"] - max(0.5, core_d * 0.35), door_z)),
        Vector((0.0, 1.0, 0.0)),
        distance=max(1.5, core_d * 1.1),
    )
    if ok and abs(loc.x) < core_w * 0.18:
        door_y = loc.y - 0.01
    else:
        door_y = metrics["y_min"] + min(0.45, core_d * 0.18)
    door_w = min(0.32, core_w * 0.14)
    door_h = min(0.48, height * 0.22)
    g = bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(door_w, 0.03, door_h), verts=g["verts"])
    bmesh.ops.translate(bm, vec=(0.0, door_y, door_z), verts=g["verts"])

    name = f"{prefix}_Core_Emissive"
    me = bpy.data.meshes.new(f"{name}_Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.data.materials.append(build_emissive_material("Mat_Building_Emissive"))
    return obj


def build_courtyard(metrics, mat_courtyard, prefix="MainHall"):
    """Model a crisp symmetrical quad-topology outer marble terrace, balustrades, corner urns, and 2-flight red-carpet staircase."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    # Atlas UV rects: (u0, v0, u1, v1)
    UV_MARBLE = (0.02, 0.52, 0.48, 0.98)
    UV_RELIEF = (0.52, 0.52, 0.98, 0.98)
    UV_CARPET = (0.01, 0.02, 0.49, 0.48)
    UV_STEP = (0.52, 0.16, 0.98, 0.48)
    UV_CURB = (0.52, 0.02, 0.98, 0.13)

    core_w = metrics["x_max"] - metrics["x_min"]
    core_d = metrics["y_max"] - metrics["y_min"]
    w_scale = max(0.45, min(1.3, core_w / 3.9))
    deck_z = 0.24 * w_scale
    # Generous outer marble courtyard perimeter scaled cleanly from main-hall proportion
    outer_hw = core_w * 0.5 + 1.18 * w_scale
    outer_hy_front = metrics["y_min"] - 1.38 * w_scale
    outer_hy_back = metrics["y_max"] + 0.96 * w_scale
    outer_d = outer_hy_back - outer_hy_front
    outer_cy = 0.5 * (outer_hy_front + outer_hy_back)

    # 1. Outer stepped marble terrace slab (wrapped seamlessly around core base at Z=0)
    # Build as 4 perimeter apron slabs so inner core footprint isn't z-fighting underneath
    slab_pad = 0.08
    # Front apron
    fy_max = metrics["y_min"] + slab_pad
    add_uv_box(
        bm, uv_layer,
        (0.0, 0.5 * (outer_hy_front + fy_max), deck_z * 0.5),
        (outer_hw * 2.0, fy_max - outer_hy_front, deck_z),
        UV_MARBLE,
    )
    # Back apron
    by_min = metrics["y_max"] - slab_pad
    add_uv_box(
        bm, uv_layer,
        (0.0, 0.5 * (by_min + outer_hy_back), deck_z * 0.5),
        (outer_hw * 2.0, outer_hy_back - by_min, deck_z),
        UV_MARBLE,
    )
    # Left apron (0.002 clearance to avoid coplanar faces with front/back aprons)
    add_uv_box(
        bm, uv_layer,
        (0.5 * (-outer_hw + metrics["x_min"] + slab_pad), 0.5 * (fy_max + by_min), deck_z * 0.5),
        ((metrics["x_min"] + slab_pad) - (-outer_hw), max(0.01, (by_min - fy_max) - 0.004), deck_z),
        UV_MARBLE,
    )
    # Right apron (0.002 clearance to avoid coplanar faces with front/back aprons)
    add_uv_box(
        bm, uv_layer,
        (0.5 * (metrics["x_max"] - slab_pad + outer_hw), 0.5 * (fy_max + by_min), deck_z * 0.5),
        (outer_hw - (metrics["x_max"] - slab_pad), max(0.01, (by_min - fy_max) - 0.004), deck_z),
        UV_MARBLE,
    )

    # Subtle stepped granite base molding / retaining curb around outer perimeter
    curb_h = 0.08
    curb_w = 0.14
    for sy in (outer_hy_front - curb_w * 0.4, outer_hy_back + curb_w * 0.4):
        add_uv_box(bm, uv_layer, (0.0, sy, curb_h * 0.5), (outer_hw * 2.0 + curb_w * 1.6, curb_w, curb_h), UV_CURB)
    for sx in (-outer_hw - curb_w * 0.4, outer_hw + curb_w * 0.4):
        add_uv_box(bm, uv_layer, (sx, outer_cy, curb_h * 0.5), (curb_w, outer_d, curb_h), UV_CURB)

    # 2. Outer carved marble balustrades with rail posts & ball finials
    rail_inset = 0.11
    rx = outer_hw - rail_inset
    ry_f = outer_hy_front + rail_inset
    ry_b = outer_hy_back - rail_inset
    opening_hw = 0.78  # front ceremonial stair gap (clears cheek walls & stone lanterns)

    def add_balustrade_run(p0, p1, num_panels):
        x0, y0 = p0
        x1, y1 = p1
        dx = x1 - x0
        dy = y1 - y0
        seg_len = math.hypot(dx, dy)
        is_x = abs(dx) >= abs(dy)
        panel_len = seg_len / max(1, num_panels)
        panel_h = 0.34
        panel_t = 0.09
        for i in range(num_panels):
            t = (i + 0.5) / num_panels
            px = x0 + dx * t
            py = y0 + dy * t
            # Panel body
            add_uv_box(
                bm, uv_layer,
                (px, py, deck_z + panel_h * 0.5),
                (panel_len - 0.10, panel_t, panel_h) if is_x else (panel_t, panel_len - 0.10, panel_h),
                UV_RELIEF,
            )
            # Top coping rail cap
            add_uv_box(
                bm, uv_layer,
                (px, py, deck_z + panel_h + 0.03),
                (panel_len - 0.06, panel_t + 0.06, 0.06) if is_x else (panel_t + 0.06, panel_len - 0.06, 0.06),
                UV_STEP,
            )
        # Posts along run (skip end corners handled separately)
        for i in range(num_panels + 1):
            t = i / num_panels
            px = x0 + dx * t
            py = y0 + dy * t
            add_uv_box(bm, uv_layer, (px, py, deck_z + 0.23), (0.14, 0.14, 0.46), UV_STEP)
            add_uv_box(bm, uv_layer, (px, py, deck_z + 0.49), (0.18, 0.18, 0.06), UV_STEP)
            add_uv_box(bm, uv_layer, (px, py, deck_z + 0.555), (0.11, 0.11, 0.07), UV_RELIEF)

    # Front left & right runs (leaving central stair opening)
    add_balustrade_run((-rx, ry_f), (-opening_hw, ry_f), 3)
    add_balustrade_run((opening_hw, ry_f), (rx, ry_f), 3)
    # Back full run
    add_balustrade_run((-rx, ry_b), (rx, ry_b), 7)
    # Left & right side runs
    add_balustrade_run((-rx, ry_f), (-rx, ry_b), 6)
    add_balustrade_run((rx, ry_f), (rx, ry_b), 6)

    # 3. Four sculpted quad corner ceremonial urn finials (matching winter sprite!)
    urn_profile = [
        (0.16, deck_z + 0.0),
        (0.16, deck_z + 0.36),
        (0.19, deck_z + 0.42),
        (0.11, deck_z + 0.48),
        (0.20, deck_z + 0.62),
        (0.19, deck_z + 0.72),
        (0.14, deck_z + 0.79),
        (0.18, deck_z + 0.85),
        (0.08, deck_z + 0.89),
    ]
    for ux, uy in [(-rx, ry_f), (rx, ry_f), (-rx, ry_b), (rx, ry_b)]:
        add_uv_lathe(bm, uv_layer, (ux, uy), urn_profile, segments=8, uv_rect=UV_RELIEF)

    # 4. Inner raised flanking marble curbing along outer apron mid-step (matches double terrace wall in sprite)
    inner_hw = core_w * 0.5 + 0.46
    inner_y_f = metrics["y_min"] - 0.52
    add_uv_box(bm, uv_layer, (0.5 * (-inner_hw - opening_hw), inner_y_f, deck_z + 0.14), (inner_hw - opening_hw, 0.09, 0.28), UV_RELIEF)
    add_uv_box(bm, uv_layer, (0.5 * (opening_hw + inner_hw), inner_y_f, deck_z + 0.14), (inner_hw - opening_hw, 0.09, 0.28), UV_RELIEF)
    for ix in (-inner_hw, inner_hw):
        add_uv_box(bm, uv_layer, (ix, 0.5 * (inner_y_f + metrics["y_max"] + 0.28), deck_z + 0.14), (0.09, (metrics["y_max"] + 0.28) - inner_y_f, 0.28), UV_RELIEF)

    # 5. Two-flight crimson-carpeted ceremonial staircase descending forward (-Y)
    stair_w = 1.24
    carpet_w = 0.62
    plinth_z = max(deck_z + 0.12, metrics["plinth_top_z"] + 0.01)

    # Upper landing & flight (from palace plinth edge across to outer balustrade opening)
    u_top_y = metrics["y_min"] + 0.12
    u_bot_y = ry_f + 0.18
    u_steps = 5
    for i in range(u_steps):
        frac = (i + 1) / u_steps
        step_z = deck_z + (plinth_z - deck_z) * (1.0 - frac + 1.0 / u_steps)
        step_z = min(plinth_z, step_z)
        sy = u_top_y + (u_bot_y - u_top_y) * ((i + 0.5) / u_steps)
        sd = (u_top_y - u_bot_y) / u_steps + 0.03
        add_uv_box(bm, uv_layer, (0.0, sy, 0.5 * (deck_z + step_z)), (stair_w, sd, max(0.03, step_z - deck_z)), UV_STEP)
        # Crimson carpet tread overlay
        add_uv_box(bm, uv_layer, (0.0, sy, step_z + 0.012), (carpet_w, sd + 0.01, 0.024), UV_CARPET)

    # Mid flat landing bridging through the front balustrade opening (raised +0.014 to eliminate coplanar z-fighting with front apron)
    mid_y_top = ry_f + 0.24
    mid_y_bot = outer_hy_front - 0.10
    mid_d = mid_y_top - mid_y_bot
    mid_top_z = deck_z + 0.014
    add_uv_box(bm, uv_layer, (0.0, 0.5 * (mid_y_top + mid_y_bot), mid_top_z * 0.5), (stair_w, mid_d, mid_top_z), UV_STEP)
    add_uv_box(bm, uv_layer, (0.0, 0.5 * (mid_y_top + mid_y_bot), mid_top_z + 0.012), (carpet_w, mid_d + 0.02, 0.024), UV_CARPET)

    # Lower flight descending from outer courtyard edge down to ground Z=0.0
    l_top_y = mid_y_bot
    l_bot_y = outer_hy_front - 0.92
    l_steps = 5
    for i in range(l_steps):
        step_z = deck_z * (1.0 - (i + 0.35) / l_steps)
        sy = l_top_y + (l_bot_y - l_top_y) * ((i + 0.5) / l_steps)
        sd = (l_top_y - l_bot_y) / l_steps + 0.03
        add_uv_box(bm, uv_layer, (0.0, sy, step_z * 0.5), (stair_w, sd, max(0.03, step_z)), UV_STEP)
        add_uv_box(bm, uv_layer, (0.0, sy, step_z + 0.012), (carpet_w, sd + 0.01, 0.024), UV_CARPET)

    # Sloped carved stone cheek walls flanking the staircase
    for side in (-1.0, 1.0):
        cx = side * (stair_w * 0.5 + 0.09)
        # Upper cheek wall
        add_uv_box(bm, uv_layer, (cx, 0.5 * (u_top_y + u_bot_y), 0.5 * (deck_z + plinth_z) + 0.05), (0.16, u_top_y - u_bot_y + 0.14, (plinth_z - deck_z) + 0.16), UV_RELIEF)
        # Lower cheek wall stepped down neatly
        for j in range(3):
            sh = (deck_z + 0.18) * (1.0 - j * 0.25)
            sy = l_top_y + (l_bot_y - l_top_y) * ((j + 0.5) / 3.0)
            sd = (l_top_y - l_bot_y) / 3.0 + 0.05
            add_uv_box(bm, uv_layer, (cx, sy, sh * 0.5), (0.16, sd, sh), UV_RELIEF)

    # 4 stone pillar lanterns flanking the stair gate and lower foot (positioned clear of balustrade posts)
    for lx_sign in (-1.0, 1.0):
        for lx, ly, base_z in [
            (lx_sign * (opening_hw + 0.20), ry_f + 0.22, deck_z),
            (lx_sign * (stair_w * 0.5 + 0.16), l_bot_y + 0.06, 0.0),
        ]:
            add_uv_box(bm, uv_layer, (lx, ly, base_z + 0.24), (0.17, 0.17, 0.48), UV_STEP)
            add_uv_box(bm, uv_layer, (lx, ly, base_z + 0.53), (0.13, 0.13, 0.12), UV_RELIEF)
            add_uv_box(bm, uv_layer, (lx, ly, base_z + 0.62), (0.24, 0.24, 0.07), UV_CURB)

    court_name = f"{prefix}_Courtyard"
    me = bpy.data.meshes.new(f"{court_name}_Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(court_name, me)
    obj.data.materials.append(mat_courtyard)

    layout = {
        "outer_hw": outer_hw,
        "outer_hy_front": outer_hy_front,
        "outer_hy_back": outer_hy_back,
        "deck_z": deck_z,
        "rx": rx,
        "ry_f": ry_f,
        "ry_b": ry_b,
        "opening_hw": opening_hw,
        "l_bot_y": l_bot_y,
    }
    print(f"Built {court_name}: {mesh_poly_stats(obj)}")
    return obj, layout


def build_snow_core(core, metrics, img_base_color, mat_snow, prefix="MainHall", snow_normal_z=0.55, is_main_hall=True):
    """Draped puffy quad-only snowdrifts across roofs & upper ledges via ray-casting."""
    base_px = None
    bw = bh = 0
    if is_main_hall and img_base_color is not None:
        bw, bh = img_base_color.size[0], img_base_color.size[1]
        base_px = np.empty(bw * bh * 4, dtype=np.float32)
        img_base_color.pixels.foreach_get(base_px)
        base_px = base_px.reshape((bh, bw, 4))

    uv_layer_core = core.data.uv_layers.active.data if core.data.uv_layers.active else None
    polys = core.data.polygons

    def sample_poly_rgb(face_idx):
        if base_px is None or uv_layer_core is None:
            return (0.5, 0.5, 0.5)
        p = polys[face_idx]
        if len(p.loop_indices) == 0:
            return (0.5, 0.5, 0.5)
        u_avg = sum(uv_layer_core[li].uv.x for li in p.loop_indices) / len(p.loop_indices)
        v_avg = sum(uv_layer_core[li].uv.y for li in p.loop_indices) / len(p.loop_indices)
        px_x = int(max(0, min(bw - 1, (u_avg % 1.0) * (bw - 1))))
        px_y = int(max(0, min(bh - 1, (v_avg % 1.0) * (bh - 1))))
        c = base_px[px_y, px_x]
        return float(c[0]), float(c[1]), float(c[2])

    x0 = metrics["full_x_min"] - 0.05
    x1 = metrics["full_x_max"] + 0.05
    y0 = metrics["full_y_min"] - 0.05
    y1 = metrics["full_y_max"] + 0.05
    z_min = metrics.get("z_min", 0.0)
    z_max = metrics["z_max"]
    height = max(z_max - z_min, 0.25)
    span = max(x1 - x0, y1 - y0, 0.25)
    z_top = z_max + max(1.0, height * 0.35)

    if is_main_hall:
        nx, ny = 80, 76
        nrm_thresh = 0.30
    else:
        aspect = (y1 - y0) / max(x1 - x0, 1e-4)
        nx = 72 if aspect <= 1.0 else max(32, int(round(72 / aspect)))
        ny = 72 if aspect >= 1.0 else max(32, int(round(72 * aspect)))
        nrm_thresh = snow_normal_z

    dx = (x1 - x0) / nx
    dy = (y1 - y0) / ny
    step_drop = max(0.28, height * 0.11)
    thick_roof = max(0.025, min(0.09, span * 0.015))
    thick_plinth = thick_roof * 0.72
    skirt_drop = thick_roof * 0.75

    hit_grid = [[None for _ in range(nx + 1)] for _ in range(ny + 1)]
    valid_roof = [[False for _ in range(nx)] for _ in range(ny)]
    cell_center = [[None for _ in range(nx)] for _ in range(ny)]
    snow_mask = [[False for _ in range(nx)] for _ in range(ny)]

    for iy in range(ny + 1):
        wy = y0 + iy * dy
        for ix in range(nx + 1):
            wx = x0 + ix * dx
            ok, loc, nrm, face_idx = core.ray_cast(
                Vector((wx, wy, z_top)), Vector((0.0, 0.0, -1.0)), distance=z_top - z_min + 2.0
            )
            if not ok or nrm.z < nrm_thresh:
                continue
            if is_main_hall:
                r, g, b = sample_poly_rgb(face_idx)
                is_cobalt = (b > r + 0.04) and (b > 0.11)
                is_eave_trim = (abs(r - b) <= 0.10) and (r > 0.25) and (g > 0.25) and (b > 0.25)
                is_roof = (
                    (is_cobalt or is_eave_trim)
                    and (loc.z > metrics["plinth_top_z"] + 0.72)
                    and (loc.z < z_max - 0.24)
                )
                is_plinth_corner = (
                    (loc.z < metrics["plinth_top_z"] + 0.20)
                    and abs(loc.x) > 1.35
                    and abs(loc.y) > 1.35
                )
                if is_roof or is_plinth_corner:
                    hit_grid[iy][ix] = (loc, nrm, is_roof)
            else:
                # General upward-facing roof/ledge snow capture (keeps base trim clean)
                if loc.z >= z_min + height * 0.18 and loc.z <= z_max - height * 0.015:
                    hit_grid[iy][ix] = (loc, nrm, True)

    # Identify valid roof cells (no steep tier drop-offs across cell corners)
    for iy in range(ny):
        for ix in range(nx):
            corners = [
                hit_grid[iy][ix],
                hit_grid[iy][ix + 1],
                hit_grid[iy + 1][ix + 1],
                hit_grid[iy + 1][ix],
            ]
            if any(c is None for c in corners):
                continue
            zs = [c[0].z for c in corners]
            if max(zs) - min(zs) > step_drop * 1.25:
                continue
            avg_p = sum((c[0] for c in corners), Vector((0, 0, 0))) * 0.25
            cell_center[iy][ix] = avg_p
            if all(c[2] for c in corners):
                valid_roof[iy][ix] = True
            else:
                snow_mask[iy][ix] = True

    # Multi-source BFS distance from outer eaves, hip ridges, and tier drop-offs
    from collections import deque
    INF = 999
    eave_dist = [[INF for _ in range(nx)] for _ in range(ny)]
    q = deque()
    for iy in range(ny):
        for ix in range(nx):
            if not valid_roof[iy][ix]:
                continue
            cz = cell_center[iy][ix].z
            is_edge = False
            for dxi, dyi in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx_i, ny_i = ix + dxi, iy + dyi
                if not (0 <= nx_i < nx and 0 <= ny_i < ny and valid_roof[ny_i][nx_i]):
                    is_edge = True
                    break
                if abs(cell_center[ny_i][nx_i].z - cz) > step_drop:
                    is_edge = True
                    break
            if is_edge:
                eave_dist[iy][ix] = 0
                q.append((ix, iy))

    while q:
        cx, cy = q.popleft()
        nd = eave_dist[cy][cx] + 1
        for dxi, dyi in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nx_i, ny_i = cx + dxi, cy + dyi
            if 0 <= nx_i < nx and 0 <= ny_i < ny and valid_roof[ny_i][nx_i]:
                if abs(cell_center[ny_i][nx_i].z - cell_center[cy][cx].z) <= step_drop and nd < eave_dist[ny_i][nx_i]:
                    eave_dist[ny_i][nx_i] = nd
                    q.append((nx_i, ny_i))

    # Scalloped eave-hugging drifts + gentle wind-swept upper-ridge pockets (~50% base roof visible)
    freq_scale = 3.9 / span
    for iy in range(ny):
        for ix in range(nx):
            if not valid_roof[iy][ix]:
                continue
            p = cell_center[iy][ix]
            px, py, pz = p.x * freq_scale, p.y * freq_scale, p.z * freq_scale
            scallop = 0.5 + 0.5 * (
                0.55 * math.sin(px * 2.4 + py * 1.7 + pz * 1.1)
                + 0.45 * math.cos(px * 3.7 - py * 2.9 + 0.6)
            )
            ridge_pocket = (
                0.55 * math.sin(px * 2.1 - py * 1.4 + pz * 1.5)
                + 0.45 * math.cos(px * 3.2 + py * 2.6 - 0.8)
            )
            if eave_dist[iy][ix] <= 2.2 + 4.0 * scallop or (p.z > z_min + height * 0.62 and ridge_pocket > 0.52):
                snow_mask[iy][ix] = True

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    top_verts = {}

    def is_interior_vertex(ix, iy):
        for dy_i in (-1, 0):
            for dx_i in (-1, 0):
                cx_i = ix + dx_i
                cy_i = iy + dy_i
                if not (0 <= cx_i < nx and 0 <= cy_i < ny and snow_mask[cy_i][cx_i]):
                    return False
        return True

    for iy in range(ny):
        for ix in range(nx):
            if not snow_mask[iy][ix]:
                continue
            coords = [(ix, iy), (ix + 1, iy), (ix + 1, iy + 1), (ix, iy + 1)]
            ring = []
            for vx_i, vy_i in coords:
                key = (vx_i, vy_i)
                if key not in top_verts:
                    loc, nrm, is_roof = hit_grid[vy_i][vx_i]
                    interior = is_interior_vertex(vx_i, vy_i)
                    thickness = (thick_roof if is_roof else thick_plinth) if interior else thick_roof * 0.2
                    wpos = loc + nrm.normalized() * thickness
                    if not interior:
                        wpos.z -= thick_roof * 0.4
                    top_verts[key] = bm.verts.new(wpos)
                ring.append(top_verts[key])
            f = bm.faces.new(ring)
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = (
                    (loop.vert.co.x - x0) / max(1e-4, x1 - x0),
                    (loop.vert.co.y - y0) / max(1e-4, y1 - y0),
                )

    if len(bm.verts) > 0:
        bm.edges.ensure_lookup_table()
        all_snow_verts = list(bm.verts)
        for _ in range(3):
            bmesh.ops.smooth_vert(bm, verts=all_snow_verts, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=False)

        bm.edges.ensure_lookup_table()
        boundary_edges = [e for e in bm.edges if e.is_boundary]
        for e in boundary_edges:
            v0, v1 = e.verts[0], e.verts[1]
            b0 = bm.verts.new((v0.co.x, v0.co.y, v0.co.z - skirt_drop))
            b1 = bm.verts.new((v1.co.x, v1.co.y, v1.co.z - skirt_drop))
            f = bm.faces.new((v1, v0, b0, b1))
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = (loop.vert.co.x * 0.25, loop.vert.co.y * 0.25)

        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.002)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    snow_name = f"{prefix}_SnowCore"
    me = bpy.data.meshes.new(f"{snow_name}_Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(snow_name, me)
    obj.data.materials.append(mat_snow)
    print(f"Built {snow_name}: {mesh_poly_stats(obj)}")
    return obj


def build_snow_courtyard(metrics, layout, mat_snow, prefix="MainHall"):
    """Build clean quad snow blankets on outer courtyard terrace, balustrade caps & urn tops (leaving crimson carpet exposed)."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    deck_z = layout["deck_z"]
    outer_hw = layout["outer_hw"]
    outer_hy_f = layout["outer_hy_front"]
    outer_hy_b = layout["outer_hy_back"]
    rx = layout["rx"]
    ry_f = layout["ry_f"]
    ry_b = layout["ry_b"]
    open_hw = layout["opening_hw"]

    def add_snow_sheet(xc, yc, sx, sy, base_z, thick=0.042, seg_x=4, seg_y=4):
        verts = []
        for iy in range(seg_y + 1):
            row = []
            fy = iy / seg_y
            wy = yc + (fy - 0.5) * sy
            for ix in range(seg_x + 1):
                fx = ix / seg_x
                wx = xc + (fx - 0.5) * sx
                edge = min(fx, 1.0 - fx, fy, 1.0 - fy)
                puff = min(1.0, edge * 4.5) * thick + 0.015 * math.sin(wx * 2.3 + wy * 2.1)
                z = base_z + max(0.005, puff)
                row.append(bm.verts.new((wx, wy, z)))
            verts.append(row)
        for iy in range(seg_y):
            for ix in range(seg_x):
                f = bm.faces.new((verts[iy][ix], verts[iy][ix + 1], verts[iy + 1][ix + 1], verts[iy + 1][ix]))
                f.smooth = True
                for loop in f.loops:
                    loop[uv_layer].uv = (loop.vert.co.x * 0.3, loop.vert.co.y * 0.3)

    # Outer terrace snow blankets left/right of front stairs & back courtyard
    for side in (-1.0, 1.0):
        # Front courtyard wing (strictly clear of the central carpet stair corridor)
        fx0 = side * (open_hw + 0.14)
        fx1 = side * (outer_hw - 0.18)
        add_snow_sheet(0.5 * (fx0 + fx1), 0.5 * (outer_hy_f + metrics["y_min"]), abs(fx1 - fx0), (metrics["y_min"] - outer_hy_f) - 0.16, deck_z, 0.045, 5, 4)
        # Side courtyard wing
        sx0 = side * (metrics["x_max"] + 0.08)
        sx1 = side * (outer_hw - 0.18)
        add_snow_sheet(0.5 * (sx0 + sx1), 0.5 * (metrics["y_min"] + metrics["y_max"]), abs(sx1 - sx0), (metrics["y_max"] - metrics["y_min"]) + 0.4, deck_z, 0.042, 4, 6)

    # Back courtyard snow blanket
    add_snow_sheet(0.0, 0.5 * (metrics["y_max"] + outer_hy_b), outer_hw * 2.0 - 0.36, (outer_hy_b - metrics["y_max"]) - 0.18, deck_z, 0.048, 8, 3)

    # Crisp snow caps along balustrade top coping rails
    cap_z = deck_z + 0.375
    add_snow_sheet(0.5 * (-rx - open_hw), ry_f, abs(-open_hw - (-rx)) - 0.1, 0.13, cap_z, 0.025, 3, 1)
    add_snow_sheet(0.5 * (open_hw + rx), ry_f, abs(rx - open_hw) - 0.1, 0.13, cap_z, 0.025, 3, 1)
    add_snow_sheet(0.0, ry_b, rx * 2.0 - 0.15, 0.13, cap_z, 0.028, 6, 1)
    add_snow_sheet(-rx, 0.5 * (ry_f + ry_b), 0.13, (ry_b - ry_f) - 0.15, cap_z, 0.026, 1, 5)
    add_snow_sheet(rx, 0.5 * (ry_f + ry_b), 0.13, (ry_b - ry_f) - 0.15, cap_z, 0.026, 1, 5)

    # Snow caps on the 4 corner urns
    for ux, uy in [(-rx, ry_f), (rx, ry_f), (-rx, ry_b), (rx, ry_b)]:
        add_snow_sheet(ux, uy, 0.24, 0.24, deck_z + 0.85, 0.032, 2, 2)

    sc_name = f"{prefix}_SnowCourtyard"
    me = bpy.data.meshes.new(f"{sc_name}_Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(sc_name, me)
    obj.data.materials.append(mat_snow)
    print(f"Built {sc_name}: {mesh_poly_stats(obj)}")
    return obj


def stitch_contact_sheet(paths, cols, rows, cell_w, cell_h, out_path):
    # Update stitch_contact_sheet to save non-black PNG cleanly
    sheet = np.full((rows * cell_h, cols * cell_w, 4), 0.42, dtype=np.float32)
    sheet[..., 3] = 1.0
    for idx, vp in enumerate(paths):
        r = idx // cols
        c = idx % cols
        img = bpy.data.images.load(vp)
        px = np.empty(cell_w * cell_h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        px = px.reshape((cell_h, cell_w, 4))
        # Blender image row 0 is bottom -> place top row at highest y indices
        y_end = (rows - r) * cell_h
        y_start = y_end - cell_h
        sheet[y_start:y_end, c * cell_w:(c + 1) * cell_w, :] = px
        bpy.data.images.remove(img)
    out = bpy.data.images.new(os.path.basename(out_path), width=cols * cell_w, height=rows * cell_h, alpha=True)
    out.pixels.foreach_set(sheet.ravel())
    out.filepath_raw = out_path
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)
    print(f"Saved QA sheet: {out_path}")


def setup_qa_studio(samples=20):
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
        bg.inputs["Color"].default_value = (0.36, 0.36, 0.36, 1.0)
        bg.inputs["Strength"].default_value = 1.0

    lights = []
    for name, rot_deg, energy in [
        ("QA_Key", (52, 0, -38), 2.8),
        ("QA_Fill", (65, 0, 140), 1.7),
        ("QA_Rim", (40, 0, 12), 1.2),
        ("QA_Top", (12, 0, 0), 1.1),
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

    pts = []
    for o in visible_objs:
        for corner in o.bound_box:
            pts.append(o.matrix_world @ Vector(corner))
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    center = 0.5 * (bmin + bmax)
    span = max(bmax.x - bmin.x, bmax.y - bmin.y, bmax.z - bmin.z)

    scene = bpy.context.scene
    scene.render.resolution_x = cell_w
    scene.render.resolution_y = cell_h
    cam_obj.data.ortho_scale = span * 1.18
    dist = span * 2.8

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


def duplicate_decimate_triangulate(src_obj, new_name, target_tris, parent_empty, extra_obj=None):
    dup = src_obj.copy()
    dup.data = src_obj.data.copy()
    dup.name = new_name
    dup.data.name = f"{new_name}_Mesh"
    bpy.context.scene.collection.objects.link(dup)

    cur_tris = mesh_poly_stats(dup)["est_tris"]
    if target_tris is not None and cur_tris > target_tris:
        ratio = max(0.05, min(0.99, target_tris / float(cur_tris)))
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

    if extra_obj is not None:
        ext = extra_obj.copy()
        ext.data = extra_obj.data.copy()
        bpy.context.scene.collection.objects.link(ext)
        tri_e = ext.modifiers.new("Triangulate", type="TRIANGULATE")
        tri_e.quad_method = "SHORTEST_DIAGONAL"
        tri_e.ngon_method = "BEAUTY"
        bpy.ops.object.select_all(action="DESELECT")
        ext.select_set(True)
        bpy.context.view_layer.objects.active = ext
        bpy.ops.object.modifier_apply(modifier=tri_e.name)

        bpy.ops.object.select_all(action="DESELECT")
        ext.select_set(True)
        dup.select_set(True)
        bpy.context.view_layer.objects.active = dup
        bpy.ops.object.join()

    dup.data.validate(clean_customdata=False)
    dup.parent = parent_empty
    dup.matrix_parent_inverse = parent_empty.matrix_world.inverted()
    return dup


def main():
    args = parse_cli_args()
    slug = args.slug.strip() or "main-hall"
    is_main_hall = slug == "main-hall"
    prefix = slug_to_prefix(slug)
    qa_slug = slug.replace("-", "_")
    footprint = parse_footprint_arg(args.footprint)
    lod_budgets = parse_lod_budgets_arg(args.lod_budgets)

    os.makedirs(os.path.dirname(os.path.abspath(args.out_blend)), exist_ok=True)
    os.makedirs(args.qa_dir, exist_ok=True)
    tex_out_dir = os.path.join(args.qa_dir, "generated_textures")

    bpy.ops.wm.read_factory_settings(use_empty=True)

    col_core = ensure_collection("Core")
    col_snow_core = ensure_collection("SnowCore")
    col_courtyard = None if args.no_courtyard else ensure_collection("Courtyard")
    col_snow_court = None if args.no_courtyard else ensure_collection("SnowCourtyard")

    core, metrics, img_base = import_and_normalize_core(
        args.fbx,
        args.textures_dir,
        args.yaw_deg,
        args.plinth_width,
        prefix=prefix,
        footprint=footprint,
    )
    link_exclusively(core, col_core)

    emissive = None
    if not args.no_emissive:
        emissive = build_emissive_accents(core, metrics, prefix=prefix)
        link_exclusively(emissive, col_core)

    courtyard = None
    layout = None
    if not args.no_courtyard:
        c_alb, c_rgh, c_nrm = generate_courtyard_pbr_maps(tex_out_dir)
        mat_courtyard = build_pbr_material(
            "Mat_Building_Courtyard",
            img_albedo=c_alb,
            img_rough=c_rgh,
            img_normal=c_nrm,
            normal_strength=0.95,
            spec_ior=0.45,
        )
        courtyard, layout = build_courtyard(metrics, mat_courtyard, prefix=prefix)
        link_exclusively(courtyard, col_courtyard)

    s_alb, s_rgh, s_nrm = generate_snow_pbr_maps(tex_out_dir)
    mat_snow = build_pbr_material(
        "Mat_Building_Snow",
        img_albedo=s_alb,
        img_rough=s_rgh,
        img_normal=s_nrm,
        normal_strength=0.65,
        spec_ior=0.55,
    )
    snow_core = build_snow_core(
        core,
        metrics,
        img_base,
        mat_snow,
        prefix=prefix,
        snow_normal_z=args.snow_normal_z,
        is_main_hall=is_main_hall,
    )
    link_exclusively(snow_core, col_snow_core)

    snow_court = None
    if not args.no_courtyard and layout is not None:
        snow_court = build_snow_courtyard(metrics, layout, mat_snow, prefix=prefix)
        link_exclusively(snow_court, col_snow_court)

    # Save clean editable quad-topology .blend BEFORE creating triangulated export LODs
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.out_blend))
    print(f"Saved editable quad .blend: {args.out_blend}")

    # Render QA sheets (Cycles CPU)
    cam_obj, qa_lights = setup_qa_studio(samples=args.samples)
    core_qa_objs = [o for o in (core, emissive) if o is not None]
    all_objs = [o for o in (core, emissive, courtyard, snow_core, snow_court) if o is not None]

    views_6 = [
        ("front", Vector((0, -1, 0.08)), 1.18),
        ("back", Vector((0, 1, 0.08)), 1.18),
        ("left", Vector((-1, 0, 0.08)), 1.18),
        ("right", Vector((1, 0, 0.08)), 1.18),
        ("top", Vector((0, -0.01, 1.0)), 1.12),
        ("iso3q", Vector((-1.0, -1.0, 0.78)), 1.24),
    ]
    render_qa_sheet(
        cam_obj,
        core_qa_objs,
        all_objs,
        views_6,
        440, 330, 3, 2,
        os.path.join(args.qa_dir, f"qa_{qa_slug}_snow_off.png"),
        os.path.join(args.qa_dir, "_tmp_off"),
    )

    views_4 = [
        ("iso3q", Vector((-1.0, -1.0, 0.78)), 1.24),
        ("front", Vector((0, -1, 0.25)), 1.22),
        ("back", Vector((0, 1, 0.25)), 1.22),
        ("top", Vector((0, -0.01, 1.0)), 1.22),
    ]
    render_qa_sheet(
        cam_obj,
        all_objs,
        all_objs,
        views_4,
        512, 384, 2, 2,
        os.path.join(args.qa_dir, f"qa_{qa_slug}_winter_full.png"),
        os.path.join(args.qa_dir, "_tmp_win"),
    )

    if args.skip_export:
        print("Skipping GLB export (--skip-export).")
        return

    # Remove QA cameras/lights before exporting GLB
    bpy.data.objects.remove(cam_obj, do_unlink=True)
    for lo in qa_lights:
        bpy.data.objects.remove(lo, do_unlink=True)

    # Create 3 exclusive LOD hierarchies without mutating the saved quad .blend
    if lod_budgets is not None:
        hb, mb, lb = lod_budgets
        lod_specs = [
            ("LOD0_High", {"core": hb, "courtyard": max(600, int(hb * 0.16)), "snow_core": max(350, int(hb * 0.10)), "snow_court": max(200, int(hb * 0.05))}),
            ("LOD1_Medium", {"core": mb, "courtyard": max(300, int(mb * 0.17)), "snow_core": max(180, int(mb * 0.10)), "snow_court": max(100, int(mb * 0.05))}),
            ("LOD2_Low", {"core": lb, "courtyard": max(150, int(lb * 0.18)), "snow_core": max(90, int(lb * 0.11)), "snow_court": max(50, int(lb * 0.05))}),
        ]
    else:
        lod_specs = [
            ("LOD0_High", {"core": 15200, "courtyard": 2400, "snow_core": 1500, "snow_court": 700}),
            ("LOD1_Medium", {"core": 6800, "courtyard": 1150, "snow_core": 700, "snow_court": 320}),
            ("LOD2_Low", {"core": 2550, "courtyard": 480, "snow_core": 300, "snow_court": 140}),
        ]

    has_snow_core = len(snow_core.data.polygons) > 0
    export_objs = []
    for lod_name, budgets in lod_specs:
        empty = bpy.data.objects.new(lod_name, None)
        bpy.context.scene.collection.objects.link(empty)
        export_objs.append(empty)

        c_lod = duplicate_decimate_triangulate(core, f"{lod_name}_Core", budgets["core"], empty, extra_obj=emissive)
        tier_objs = [c_lod]
        parts_msg = [f"Core={mesh_poly_stats(c_lod)['est_tris']}"]

        if courtyard is not None:
            y_lod = duplicate_decimate_triangulate(courtyard, f"{lod_name}_Courtyard", budgets["courtyard"], empty)
            tier_objs.append(y_lod)
            parts_msg.append(f"Courtyard={mesh_poly_stats(y_lod)['est_tris']}")
        if has_snow_core:
            sc_lod = duplicate_decimate_triangulate(snow_core, f"{lod_name}_SnowCore", budgets["snow_core"], empty)
            tier_objs.append(sc_lod)
            parts_msg.append(f"SnowCore={mesh_poly_stats(sc_lod)['est_tris']}")
        if snow_court is not None:
            sy_lod = duplicate_decimate_triangulate(snow_court, f"{lod_name}_SnowCourtyard", budgets["snow_court"], empty)
            tier_objs.append(sy_lod)
            parts_msg.append(f"SnowCourtyard={mesh_poly_stats(sy_lod)['est_tris']}")

        total_t = sum(mesh_poly_stats(o)["est_tris"] for o in tier_objs)
        print(f"LOD {lod_name}: total={total_t} tris ({', '.join(parts_msg)})")
        export_objs.extend(tier_objs)

    # Remove original working meshes from export scene & export only LOD0/LOD1/LOD2
    for o in all_objs:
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
