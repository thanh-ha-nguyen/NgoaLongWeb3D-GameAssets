"""Headless Blender 4.0.2 hybrid assembler for upper-terrace environment kit (#85).

Builds the white-marble Upper Imperial Terrace (24.0 x 9.6 m, deck z=1.40):
- Dark dragon/cloud bas-relief front retaining walls (NW & SE wings flanking Ngự Đạo notch)
- Carved marble balustrades around all 4 sides (closed 360° back retaining wall)
- SE grand side staircase descending from z=1.40 down to lower SE courtyard z=0.22
- NW Đỉnh Đồng bronze cauldron sanctuary + Meshy Đỉnh Đồng + twin jade pool basins + mini stone bridge
- Far-east stone-rimmed rockery corner pond cutout with mossy granite crags (NO baked water!)
- 6 flat inlaid marble building pads (Thành Chính, Phủ Sách Lược, Tài Vụ, Quân Sự Phủ, Thao Trường, Doanh Trại)
- Toggleable UpperTerrace_SnowCore hugging balustrades & deck borders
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
    p.add_argument("--ding-fbx", required=True)
    p.add_argument("--ding-tex-dir", required=True)
    p.add_argument("--out-blend", required=True)
    p.add_argument("--out-glb", required=True)
    p.add_argument("--qa-dir", required=True)
    p.add_argument("--samples", type=int, default=14)
    return p.parse_args(raw)


def ensure_col(name):
    c = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if c.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(c)
    return c


def link_only(o, col):
    for c in list(o.users_collection):
        c.objects.unlink(o)
    col.objects.link(o)


def stats(o):
    me = o.data
    return {"polys": len(me.polygons), "est_tris": sum(max(1, len(p.vertices) - 2) for p in me.polygons)}


def height_normal(h, s=2.6):
    dx = np.roll(h, -1, 1) - np.roll(h, 1, 1)
    dy = np.roll(h, -1, 0) - np.roll(h, 1, 0)
    nx, ny, nz = -dx * s, dy * s, np.ones_like(h)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    out = np.ones((h.shape[0], h.shape[1], 4), np.float32)
    out[..., 0] = (nx / ln) * 0.5 + 0.5
    out[..., 1] = (ny / ln) * 0.5 + 0.5
    out[..., 2] = (nz / ln) * 0.5 + 0.5
    return out


def save_png(path, rgba):
    h, w, _ = rgba.shape
    u8 = (np.flipud(np.clip(rgba, 0, 1)) * 255 + 0.5).astype(np.uint8)
    raw = b"".join(b"\x00" + u8[y].tobytes() for y in range(h))
    ck = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + ck(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + ck(b"IDAT", zlib.compress(raw, 6)) + ck(b"IEND", b""))


def pack_img(name, rgba, path, cs="sRGB"):
    save_png(path, rgba)
    i = bpy.data.images.load(path); i.name = name; i.colorspace_settings.name = cs; i.pack()
    return i


def fbm(x, y, s=0.0):
    return (0.45 * np.sin(x * 13.7 + y * 7.3 + s) + 0.30 * np.cos(x * 27.1 - y * 19.3 + s * 1.7) + 0.15 * np.sin(x * 53.9 + y * 41.2 - s * 0.9) + 0.10 * np.cos(x * 101.3 - y * 89.7 + s * 2.3)) * 0.5 + 0.5


def gen_terrace_atlas(tex_dir):
    os.makedirs(tex_dir, exist_ok=True)
    sz = 1024; hf = sz // 2
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    u, v = xx / sz, yy / sz
    alb = np.ones((sz, sz, 4), np.float32)
    rgh = np.full((sz, sz), 0.65, np.float32)
    met = np.zeros((sz, sz), np.float32)
    hgt = np.full((sz, sz), 0.5, np.float32)

    # Q1: White-cream imperial marble flagstones
    lu, lv = u[hf:, :hf] * 2, (v[hf:, :hf] - 0.5) * 2
    n1 = fbm(lu * 6, lv * 6, 1.0); n2 = fbm(lu * 24, lv * 24, 3.3)
    m = (((lu * 8) % 1 < 0.035) | ((lu * 8) % 1 > 0.965) | ((lv * 8) % 1 < 0.035) | ((lv * 8) % 1 > 0.965)).astype(np.float32)
    st = 0.84 + (n1 - 0.5) * 0.08 + (n2 - 0.5) * 0.04 - m * 0.18
    alb[hf:, :hf, :3] = np.stack([st * 0.99, st * 0.97, st * 0.92], -1)
    rgh[hf:, :hf] = 0.56 + m * 0.22; hgt[hf:, :hf] = 0.60 - m * 0.34

    # Q2: Inlaid carved pad border + recessed marble
    ru, rv = (u[hf:, hf:] - 0.5) * 2, (v[hf:, hf:] - 0.5) * 2
    nr = fbm(ru * 10, rv * 10, 2.2)
    fr = ((ru < 0.12) | (ru > 0.88) | (rv < 0.12) | (rv > 0.88)).astype(np.float32)
    key_pat = (np.sin(ru * 28) * np.sin(rv * 28) > 0.3).astype(np.float32) * fr
    st2 = 0.80 - fr * 0.08 - key_pat * 0.14 + (nr - 0.5) * 0.07
    alb[hf:, hf:, :3] = np.stack([st2 * 0.98, st2 * 0.95, st2 * 0.89], -1)
    rgh[hf:, hf:] = 0.62 + key_pat * 0.18; hgt[hf:, hf:] = 0.55 - key_pat * 0.25

    # Q3: Dragon / cloud dark bronze bas-relief retaining wall panel
    cu, cv = u[:hf, :hf] * 2, v[:hf, :hf] * 2
    nc = fbm(cu * 12, cv * 8, 4.4)
    in_panel = (cu > 0.10) & (cu < 0.90) & (cv > 0.18) & (cv < 0.82)
    dragon = in_panel & (np.abs(np.sin(cu * 16.0 + np.cos(cv * 10.0) * 1.4)) < 0.32) & (fbm(cu * 24, cv * 20, 6.2) > 0.42)
    br = np.where(dragon, 0.26, 0.66 + (nc - 0.5) * 0.10 - (cv < 0.16).astype(np.float32) * 0.18)
    bg = np.where(dragon, 0.24, 0.62 + (nc - 0.5) * 0.09 - (cv < 0.16).astype(np.float32) * 0.16)
    bb = np.where(dragon, 0.21, 0.55 + (nc - 0.5) * 0.08 - (cv < 0.16).astype(np.float32) * 0.15)
    alb[:hf, :hf, :3] = np.stack([br, bg, bb], -1)
    rgh[:hf, :hf] = np.where(dragon, 0.48, 0.78)
    met[:hf, :hf] = np.where(dragon, 0.45, 0.0)
    hgt[:hf, :hf] = np.where(dragon, 0.82, 0.48 + (nc - 0.5) * 0.15)

    # Q4: Left = manicured courtyard moss-grass curb bed, Right = weathered mossy granite rock
    wu, wv = (u[:hf, hf:] - 0.5) * 2, v[:hf, hf:] * 2
    nw = fbm(wu * 18, wv * 18, 7.8)
    is_grass = wu < 0.48
    gr = np.where(is_grass, 0.28 + (nw - 0.5) * 0.10, 0.40 + (nw - 0.5) * 0.16)
    gg = np.where(is_grass, 0.49 + (nw - 0.5) * 0.12, 0.42 + (nw - 0.5) * 0.14)
    gb = np.where(is_grass, 0.20 + (nw - 0.5) * 0.06, 0.39 + (nw - 0.5) * 0.14)
    alb[:hf, hf:, :3] = np.stack([gr, gg, gb], -1)
    rgh[:hf, hf:] = 0.84; hgt[:hf, hf:] = 0.45 + nw * 0.40

    rgh_c = np.ones((sz, sz, 4), np.float32); rgh_c[..., :3] = rgh[..., None]
    met_c = np.ones((sz, sz, 4), np.float32); met_c[..., :3] = met[..., None]
    return (
        pack_img("terrace_secondary_alb", alb, os.path.join(tex_dir, "ter_alb.png"), "sRGB"),
        pack_img("terrace_secondary_rgh", rgh_c, os.path.join(tex_dir, "ter_rgh.png"), "Non-Color"),
        pack_img("terrace_secondary_met", met_c, os.path.join(tex_dir, "ter_met.png"), "Non-Color"),
        pack_img("terrace_secondary_nrm", height_normal(hgt), os.path.join(tex_dir, "ter_nrm.png"), "Non-Color"),
    )


def gen_snow(tex_dir):
    sz = 1024; yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32); u, v = xx / sz, yy / sz
    d = (0.45 * np.sin(u * 12.5 + v * 6.3) + 0.35 * np.cos(u * 18.8 - v * 25.1 + 1.1) + 0.20 * np.sin(u * 40 + v * 35)) * 0.5 + 0.5
    alb = np.ones((sz, sz, 4), np.float32); alb[..., 0] = 0.78 + d * 0.14; alb[..., 1] = 0.85 + d * 0.10; alb[..., 2] = 0.92 + d * 0.06
    rgh = np.ones((sz, sz, 4), np.float32); rgh[..., :3] = (0.74 - d * 0.16)[..., None]
    return (
        pack_img("snow_albedo", alb, os.path.join(tex_dir, "snow_alb.png"), "sRGB"),
        pack_img("snow_roughness", rgh, os.path.join(tex_dir, "snow_rgh.png"), "Non-Color"),
        pack_img("snow_normal", height_normal(d, 1.8), os.path.join(tex_dir, "snow_nrm.png"), "Non-Color"),
    )


def build_mat(name, alb, rgh=None, met=None, nrm=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial"); b = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
    if alb: t = nt.nodes.new("ShaderNodeTexImage"); t.image = alb; t.image.colorspace_settings.name = "sRGB"; nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
    if met: t = nt.nodes.new("ShaderNodeTexImage"); t.image = met; t.image.colorspace_settings.name = "Non-Color"; nt.links.new(t.outputs["Color"], b.inputs["Metallic"])
    if rgh: t = nt.nodes.new("ShaderNodeTexImage"); t.image = rgh; t.image.colorspace_settings.name = "Non-Color"; nt.links.new(t.outputs["Color"], b.inputs["Roughness"])
    if nrm: t = nt.nodes.new("ShaderNodeTexImage"); t.image = nrm; t.image.colorspace_settings.name = "Non-Color"; nm = nt.nodes.new("ShaderNodeNormalMap"); nm.inputs["Strength"].default_value = 0.9; nt.links.new(t.outputs["Color"], nm.inputs["Color"]); nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
    return m


UV_MARBLE = (0.02, 0.52, 0.48, 0.98)
UV_PAD = (0.52, 0.52, 0.98, 0.98)
UV_RELIEF = (0.02, 0.02, 0.48, 0.48)
UV_GRASS = (0.52, 0.02, 0.72, 0.48)
UV_ROCK = (0.76, 0.02, 0.98, 0.48)


def box(bm, uvl, ctr, sz, rect):
    cx, cy, cz = ctr; sx, sy, szz = sz; u0, v0, u1, v1 = rect
    g = bmesh.ops.create_cube(bm, size=1.0); vs = g["verts"]
    bmesh.ops.scale(bm, vec=(sx, sy, szz), verts=vs); bmesh.ops.translate(bm, vec=(cx, cy, cz), verts=vs)
    for f in {f for v in vs for f in v.link_faces}:
        for lp in f.loops:
            n = f.normal; co = lp.vert.co
            if abs(n.z) > 0.7: tu, tv = (co.x - (cx - sx * 0.5)) / max(sx, 1e-4), (co.y - (cy - sy * 0.5)) / max(sy, 1e-4)
            elif abs(n.y) > 0.7: tu, tv = (co.x - (cx - sx * 0.5)) / max(sx, 1e-4), (co.z - (cz - szz * 0.5)) / max(szz, 1e-4)
            else: tu, tv = (co.y - (cy - sy * 0.5)) / max(sy, 1e-4), (co.z - (cz - szz * 0.5)) / max(szz, 1e-4)
            lp[uvl].uv = (u0 + (u1 - u0) * max(0, min(1, tu)), v0 + (v1 - v0) * max(0, min(1, tv)))


def bal(bm, uvl, p0, p1, zb, snow_l):
    x0, y0 = p0; x1, y1 = p1; dx, dy = x1 - x0, y1 - y0; ln = math.hypot(dx, dy)
    if ln < 0.2: return
    is_x = abs(dx) >= abs(dy); n = max(1, int(round(ln / 0.9)))
    for i in range(n):
        t = (i + 0.5) / n; px, py = x0 + dx * t, y0 + dy * t; pl = ln / n - 0.08
        box(bm, uvl, (px, py, zb + 0.14), (pl, 0.08, 0.28) if is_x else (0.08, pl, 0.28), UV_MARBLE)
        box(bm, uvl, (px, py, zb + 0.305), (pl + 0.03, 0.13, 0.05) if is_x else (0.13, pl + 0.03, 0.05), UV_MARBLE)
    for i in range(n + 1):
        t = i / n; px, py = x0 + dx * t, y0 + dy * t
        box(bm, uvl, (px, py, zb + 0.19), (0.13, 0.13, 0.38), UV_MARBLE)
        box(bm, uvl, (px, py, zb + 0.415), (0.10, 0.10, 0.07), UV_MARBLE)
    snow_l.append((p0, p1, zb + 0.33, 0.13, 0.032))


def pad_frame(bm, uvl, cx, cy, w, d, z):
    t = 0.22; h = 0.022
    # Slightly raised inlaid perimeter frame bordering flat pad interior (building sits flush inside!)
    box(bm, uvl, (cx, cy - d * 0.5, z + h * 0.5), (w, t, h), UV_PAD)
    box(bm, uvl, (cx, cy + d * 0.5, z + h * 0.5), (w, t, h), UV_PAD)
    box(bm, uvl, (cx - w * 0.5, cy, z + h * 0.5), (t, d - t, h), UV_PAD)
    box(bm, uvl, (cx + w * 0.5, cy, z + h * 0.5), (t, d - t, h), UV_PAD)


def add_rock(bm, uvl, cx, cy, cz, sx, sy, sz, seed=0):
    rng = np.random.default_rng(seed)
    g = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.5)
    for v in g["verts"]:
        n = 0.72 + 0.45 * rng.random()
        v.co.x *= sx * n; v.co.y *= sy * n; v.co.z = max(-0.08, v.co.z * sz * (0.8 + 0.3 * rng.random()))
        v.co += Vector((cx, cy, cz))
    for f in {f for v in g["verts"] for f in v.link_faces}:
        for lp in f.loops:
            lp[uvl].uv = (UV_ROCK[0] + (UV_ROCK[2] - UV_ROCK[0]) * ((lp.vert.co.x * 0.4) % 1), UV_ROCK[1] + (UV_ROCK[3] - UV_ROCK[1]) * ((lp.vert.co.z * 0.4) % 1))


def load_ding(fbx, tex_dir):
    bpy.ops.import_scene.fbx(filepath=fbx)
    ms = [o for o in bpy.context.selected_objects if o.type == "MESH"]
    obj = ms[0]
    bpy.context.view_layer.update()
    obj.data.transform(obj.matrix_world.copy()); obj.matrix_world = Matrix.Identity(4)
    pts = [v.co.copy() for v in obj.data.vertices]
    h = max(max(v.z for v in pts) - min(v.z for v in pts), 1e-4)
    obj.data.transform(Matrix.Scale(1.28 / h, 4))
    pts = [v.co.copy() for v in obj.data.vertices]
    obj.data.transform(Matrix.Translation(Vector((-0.5 * (min(v.x for v in pts) + max(v.x for v in pts)), -0.5 * (min(v.y for v in pts) + max(v.y for v in pts)), -min(v.z for v in pts)))))
    obj.data.update()
    def lt(n, cs):
        p = os.path.join(tex_dir, n)
        if not os.path.exists(p): return None
        im = bpy.data.images.load(p); im.name = f"ding_{n}"; im.colorspace_settings.name = cs; im.pack(); return im
    m = build_mat("Mat_Terrace_DinhDong", lt("base_color.png", "sRGB"), lt("roughness.png", "Non-Color"), lt("metallic.png", "Non-Color"), lt("normal.png", "Non-Color"))
    obj.data.materials.clear(); obj.data.materials.append(m)
    for p in obj.data.polygons: p.use_smooth = True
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
    lights = [o for o in bpy.data.objects if o.type == "LIGHT"]
    if not lights:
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

    t_alb, t_rgh, t_met, t_nrm = gen_terrace_atlas(tex_dir)
    mat_ter = build_mat("Mat_Terrace_Secondary_Atlas", t_alb, t_rgh, t_met, t_nrm)
    s_alb, s_rgh, s_nrm = gen_snow(tex_dir)
    mat_snow = build_mat("Mat_Terrace_Snow", s_alb, s_rgh, None, s_nrm)

    bm = bmesh.new(); uvl = bm.loops.layers.uv.new("UVMap"); snow_l = []
    Z_DECK = 1.40

    # Main Upper Imperial Terrace deck (24.0 x 9.6 m, center [0, 0])
    # NW Wing (x: -12.0 .. -3.1, y: -4.2 .. +4.8)
    box(bm, uvl, (-7.55, 0.30, Z_DECK * 0.5), (8.9, 9.0, Z_DECK), UV_MARBLE)
    # SE Wing (x: +3.1 .. +12.0, y: -4.2 .. +4.8)
    box(bm, uvl, (7.55, 0.30, Z_DECK * 0.5), (8.9, 9.0, Z_DECK), UV_MARBLE)
    # Rear Center Imperial Keep slab (x: -3.1 .. +3.1, y: -0.9 .. +4.8)
    box(bm, uvl, (0.0, 1.95, Z_DECK * 0.5), (6.2, 5.7, Z_DECK), UV_MARBLE)
    # Slight elevated dais directly under Thành Chính
    box(bm, uvl, (0.0, 1.25, Z_DECK + 0.08), (4.5, 3.3, 0.16), UV_MARBLE)

    # Dark dragon/cloud bas-relief panels along NW & SE front retaining walls!
    for rx_c in (-9.6, -5.8, 5.8, 9.6):
        box(bm, uvl, (rx_c, -4.26, Z_DECK * 0.5), (3.1, 0.12, Z_DECK - 0.14), UV_RELIEF)
    # Rear retaining wall trim panels
    for rx_c in (-8.5, -2.5, 2.5, 8.5):
        box(bm, uvl, (rx_c, 4.86, Z_DECK * 0.5), (4.8, 0.12, Z_DECK - 0.14), UV_RELIEF)

    # Carved marble balustrades wrapping all 4 edges (openings at Ngự Đạo notch & SE grand stair)
    bal(bm, uvl, (-11.9, -4.1), (-3.2, -4.1), Z_DECK, snow_l)
    bal(bm, uvl, (3.2, -4.1), (6.9, -4.1), Z_DECK, snow_l)
    bal(bm, uvl, (8.7, -4.1), (11.9, -4.1), Z_DECK, snow_l)
    bal(bm, uvl, (-11.9, 4.7), (11.9, 4.7), Z_DECK, snow_l)
    bal(bm, uvl, (-11.9, -4.1), (-11.9, 4.7), Z_DECK, snow_l)
    bal(bm, uvl, (11.9, -4.1), (11.9, 4.7), Z_DECK, snow_l)
    # Inner notch balustrades flanking sunken forecourt
    bal(bm, uvl, (-3.2, -4.1), (-3.2, -0.9), Z_DECK, snow_l)
    bal(bm, uvl, (3.2, -4.1), (3.2, -0.9), Z_DECK, snow_l)

    # SE Grand Side Staircase descending diagonally out toward lower SE courtyard (z=1.40 -> 0.22)
    n_st = 9
    for i in range(n_st):
        sz = Z_DECK * (1.0 - (i + 0.35) / n_st)
        sy = -4.25 - i * 0.28
        box(bm, uvl, (7.8, sy, sz * 0.5), (1.75, 0.32, max(0.08, sz)), UV_MARBLE)
    for sx_s in (6.84, 8.76):
        box(bm, uvl, (sx_s, -5.35, 0.72), (0.18, 2.55, 1.44), UV_MARBLE)
        snow_l.append(((sx_s, -4.20), (sx_s, -6.50), 1.44, 0.16, 0.03))

    # NW Đỉnh Đồng bronze cauldron sanctuary + twin empty jade pool basins + mini stone bridge
    box(bm, uvl, (-9.4, 2.55, Z_DECK + 0.10), (2.4, 2.2, 0.20), UV_MARBLE)
    box(bm, uvl, (-9.4, 2.55, Z_DECK + 0.24), (1.5, 1.5, 0.08), UV_MARBLE)
    # Lawn curb borders surrounding sanctuary & twin reflection pool rims (NO water plane!)
    box(bm, uvl, (-9.4, 0.85, Z_DECK + 0.04), (3.4, 0.26, 0.08), UV_GRASS)
    for px in (-10.35, -8.45):
        box(bm, uvl, (px, 1.05, Z_DECK + 0.06), (1.15, 0.14, 0.12), UV_MARBLE)
        box(bm, uvl, (px, 0.45, Z_DECK + 0.06), (1.15, 0.14, 0.12), UV_MARBLE)
    # Mini stone arch bridge between twin jade pools
    box(bm, uvl, (-9.4, 0.75, Z_DECK + 0.16), (0.72, 1.0, 0.16), UV_MARBLE)
    box(bm, uvl, (-9.76, 0.75, Z_DECK + 0.30), (0.08, 1.0, 0.20), UV_MARBLE)
    box(bm, uvl, (-9.04, 0.75, Z_DECK + 0.30), (0.08, 1.0, 0.20), UV_MARBLE)

    # Far-East rockery corner pond frame + mossy granite crags (NO baked water!)
    box(bm, uvl, (10.3, -2.5, Z_DECK + 0.05), (2.4, 2.2, 0.10), UV_GRASS)
    for idx, (rx, ry, sx, sy, sz) in enumerate([
        (10.8, -1.9, 0.85, 0.72, 0.95), (10.1, -2.2, 0.65, 0.58, 0.62), (11.1, -2.9, 0.70, 0.62, 0.78),
    ]):
        add_rock(bm, uvl, rx, ry, Z_DECK + 0.12, sx, sy, sz, seed=idx + 11)

    # 6 Flat Inlaid Marble Building Pads (exact screenshot alignment!)
    pad_frame(bm, uvl, 0.0, 1.25, 4.1, 3.0, Z_DECK + 0.16)     # 1. Thành Chính (main-hall)
    pad_frame(bm, uvl, -5.2, 0.25, 2.9, 2.4, Z_DECK)           # 2. Phủ Sách Lược (strategy-hall)
    pad_frame(bm, uvl, -4.6, 3.15, 2.5, 2.1, Z_DECK)           # 3. Tài Vụ (finance-office)
    pad_frame(bm, uvl, 4.8, 0.55, 2.7, 2.3, Z_DECK)            # 4. Quân Sự Phủ (military-hall)
    pad_frame(bm, uvl, 8.6, 0.45, 2.9, 2.4, Z_DECK)            # 5. Thao Trường (training-ground)
    pad_frame(bm, uvl, 4.9, -2.55, 2.8, 2.2, Z_DECK)           # 6. Doanh Trại (barracks)

    # Subtle outer margin snow strips (keeps all 6 inlaid building pads clear!)
    snow_l.extend([
        ((-11.4, -3.6), (-3.8, -3.6), Z_DECK, 0.65, 0.032),
        ((3.8, -3.6), (11.4, -3.6), Z_DECK, 0.65, 0.032),
        ((-11.4, 4.25), (11.4, 4.25), Z_DECK, 0.65, 0.032),
    ])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ter_me = bpy.data.meshes.new("UpperTerrace_Slab_Mesh"); bm.to_mesh(ter_me); bm.free()
    ter_obj = bpy.data.objects.new("UpperTerrace_Slab", ter_me); ter_obj.data.materials.append(mat_ter); link_only(ter_obj, col_core)

    ding_obj = load_ding(args.ding_fbx, args.ding_tex_dir)
    ding_obj.name = "DinhDong_Bronze"
    ding_obj.location = (-9.4, 2.55, Z_DECK + 0.28)
    link_only(ding_obj, col_core)

    # SnowCore mesh
    sbm = bmesh.new(); suvl = sbm.loops.layers.uv.new("UVMap")
    for p0, p1, zb, w, th in snow_l:
        x0, y0 = p0; x1, y1 = p1; dx, dy = x1 - x0, y1 - y0; ln = max(1e-4, math.hypot(dx, dy))
        nx, ny = -dy / ln * w * 0.5, dx / ln * w * 0.5
        v = [
            sbm.verts.new((x0 - nx, y0 - ny, zb)), sbm.verts.new((x1 - nx, y1 - ny, zb)),
            sbm.verts.new((x1 + nx, y1 + ny, zb)), sbm.verts.new((x0 + nx, y0 + ny, zb)),
            sbm.verts.new((x0 - nx * 0.85, y0 - ny * 0.85, zb + th)), sbm.verts.new((x1 - nx * 0.85, y1 - ny * 0.85, zb + th)),
            sbm.verts.new((x1 + nx * 0.85, y1 + ny * 0.85, zb + th)), sbm.verts.new((x0 + nx * 0.85, y0 + ny * 0.85, zb + th)),
        ]
        for fv in ((v[4], v[5], v[6], v[7]), (v[0], v[1], v[5], v[4]), (v[2], v[3], v[7], v[6])):
            f = sbm.faces.new(fv); f.smooth = True
            for lp in f.loops: lp[suvl].uv = (lp.vert.co.x * 0.25, lp.vert.co.y * 0.25)
    bmesh.ops.recalc_face_normals(sbm, faces=sbm.faces)
    sme = bpy.data.meshes.new("UpperTerrace_SnowCore_Mesh"); sbm.to_mesh(sme); sbm.free()
    snow_obj = bpy.data.objects.new("UpperTerrace_SnowCore", sme); snow_obj.data.materials.append(mat_snow); link_only(snow_obj, col_snow)

    bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.out_blend))
    core_o = [ter_obj, ding_obj]; all_o = core_o + [snow_obj]
    render_qa(core_o, all_o, [("front", Vector((0, -1, 0.35)), 1.15), ("back", Vector((0, 1, 0.35)), 1.15), ("left", Vector((-1, 0, 0.35)), 1.15), ("right", Vector((1, 0, 0.35)), 1.15), ("top", Vector((0, -0.01, 1)), 1.12), ("iso", Vector((-0.82, -1, 0.65)), 1.25)], 460, 340, 3, 2, os.path.join(args.qa_dir, "qa_upper_terrace_snow_off.png"), os.path.join(args.qa_dir, "_off"), args.samples)
    render_qa(all_o, all_o, [("iso", Vector((-0.82, -1, 0.65)), 1.25), ("iso_ne", Vector((0.82, 1, 0.65)), 1.25), ("front", Vector((0, -1, 0.3)), 1.15), ("top", Vector((0, -0.01, 1)), 1.12)], 512, 384, 2, 2, os.path.join(args.qa_dir, "qa_upper_terrace_winter_full.png"), os.path.join(args.qa_dir, "_win"), args.samples)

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
    for ln, (bc, bs) in [("LOD0_High", (22000, 1200)), ("LOD1_Medium", (10000, 580)), ("LOD2_Low", (3800, 260))]:
        e = bpy.data.objects.new(ln, None); bpy.context.scene.collection.objects.link(e); exp.append(e)
        cl = dup_dec_tri(joined, f"{ln}_Core", bc, e); sl = dup_dec_tri(snow_obj, f"{ln}_SnowCore", bs, e)
        print(f"LOD {ln}: Core={stats(cl)['est_tris']}, SnowCore={stats(sl)['est_tris']}")
        exp.extend([cl, sl])
    for o in all_o + [joined]: bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in exp: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(args.out_glb), export_format="GLB", use_selection=True, export_yup=True, export_apply=True, export_texcoords=True, export_normals=True, export_materials="EXPORT", export_lights=False, export_cameras=False)


if __name__ == "__main__":
    main()
