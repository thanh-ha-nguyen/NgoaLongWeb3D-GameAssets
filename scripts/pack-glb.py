import argparse
import json
import os
import sys
import bpy


def parse_args():
    argv = sys.argv
    if '--' in argv:
        argv = argv[argv.index('--') + 1 :]
    else:
        argv = []

    parser = argparse.ArgumentParser(description='Pack rigged Meshy GLBs + 3 skinned LODs into one WebP GLB.')
    parser.add_argument('--base-glb', required=True)
    parser.add_argument('--anims-json', required=True)
    parser.add_argument('--out-glb', required=True)
    parser.add_argument('--lod1-ratio', type=float, default=0.45)
    parser.add_argument('--lod2-ratio', type=float, default=0.18)
    parser.add_argument('--webp-quality', type=int, default=85)
    return parser.parse_args(argv)


def tri_count(mesh_obj):
    mesh_obj.data.calc_loop_triangles()
    return len(mesh_obj.data.loop_triangles)


def purge_orphans(keep_actions):
    for m in list(bpy.data.meshes):
        if m.users == 0:
            bpy.data.meshes.remove(m)
    for arm in list(bpy.data.armatures):
        if arm.users == 0:
            bpy.data.armatures.remove(arm)
    for mat in list(bpy.data.materials):
        if mat.users == 0:
            bpy.data.materials.remove(mat)
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)
    for act in list(bpy.data.actions):
        if act not in keep_actions and act.users == 0:
            bpy.data.actions.remove(act)


def create_lod_mesh(armature, base_mesh, name, target_ratio, max_tris_if_uv_delimited=None):
    lod_obj = base_mesh.copy()
    lod_obj.data = base_mesh.data.copy()
    lod_obj.name = name
    lod_obj.data.name = f'{name}_Mesh'

    target_col = base_mesh.users_collection[0] if base_mesh.users_collection else bpy.context.scene.collection
    target_col.objects.link(lod_obj)

    lod_obj.parent = armature
    lod_obj.matrix_parent_inverse = base_mesh.matrix_parent_inverse.copy()

    for mod in lod_obj.modifiers:
        if mod.type == 'ARMATURE':
            mod.object = armature

    def run_decimate(ratio, delimit_set):
        old_data = lod_obj.data
        lod_obj.data = base_mesh.data.copy()
        lod_obj.data.name = f'{name}_Mesh'
        if old_data.users == 0:
            bpy.data.meshes.remove(old_data)

        dec = lod_obj.modifiers.new(name='DecimateLOD', type='DECIMATE')
        dec.decimate_type = 'COLLAPSE'
        dec.ratio = ratio
        dec.use_collapse_triangulate = True
        dec.delimit = delimit_set

        bpy.ops.object.select_all(action='DESELECT')
        lod_obj.select_set(True)
        bpy.context.view_layer.objects.active = lod_obj
        bpy.ops.object.modifier_move_to_index(modifier=dec.name, index=0)
        bpy.ops.object.modifier_apply(modifier=dec.name)
        return tri_count(lod_obj)

    tris = run_decimate(target_ratio, {'UV'})
    if max_tris_if_uv_delimited is not None and tris > max_tris_if_uv_delimited:
        tris = run_decimate(target_ratio, set())

    assert len(lod_obj.vertex_groups) == len(base_mesh.vertex_groups), (
        f'{name} vertex_groups mismatch: {len(lod_obj.vertex_groups)} vs {len(base_mesh.vertex_groups)}'
    )
    assert any(m.type == 'ARMATURE' and m.object == armature for m in lod_obj.modifiers), (
        f'{name} missing ARMATURE modifier'
    )
    print(f'Created {name}: {len(lod_obj.data.vertices)} verts, {tris} tris, {len(lod_obj.vertex_groups)} vertex groups')
    return lod_obj


def main():
    args = parse_args()
    with open(args.anims_json, 'r', encoding='utf-8') as f:
        anim_clips = json.load(f)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=args.base_glb)

    armatures = [o for o in bpy.data.objects if o.type == 'ARMATURE']
    assert len(armatures) == 1, f'Expected 1 armature in base GLB, got {len(armatures)}'
    armature = armatures[0]
    armature.name = 'Armature'

    base_mesh = None
    for obj in list(bpy.data.objects):
        if obj == armature:
            continue
        has_arm_mod = obj.type == 'MESH' and any(m.type == 'ARMATURE' for m in obj.modifiers)
        if obj.name == 'Mesh_0' or has_arm_mod:
            if base_mesh is None:
                base_mesh = obj
                continue
        bpy.data.objects.remove(obj, do_unlink=True)

    assert base_mesh is not None, 'Base Mesh_0 not found'
    base_mesh.name = 'LOD0_High'
    base_mesh.data.name = 'LOD0_High_Mesh'

    armature.animation_data_create()
    armature.animation_data.action = None

    keep_actions = set()
    purge_orphans(keep_actions)

    for entry in anim_clips:
        clip_name = entry['name']
        glb_path = entry['path']
        before_objs = set(bpy.data.objects)
        before_acts = set(bpy.data.actions)

        bpy.ops.import_scene.gltf(filepath=glb_path)

        new_objs = [o for o in bpy.data.objects if o not in before_objs]
        new_acts = [a for a in bpy.data.actions if a not in before_acts]

        chosen_act = None
        for obj in new_objs:
            if obj.type == 'ARMATURE' and obj.animation_data and obj.animation_data.action:
                chosen_act = obj.animation_data.action
                break
        if chosen_act is None and new_acts:
            chosen_act = new_acts[0]

        assert chosen_act is not None, f'No action imported from {glb_path}'

        chosen_act.name = clip_name
        chosen_act.use_fake_user = True
        keep_actions.add(chosen_act)

        track = armature.animation_data.nla_tracks.new()
        track.name = clip_name
        start_frame = int(round(chosen_act.frame_range[0]))
        strip = track.strips.new(clip_name, start_frame, chosen_act)
        if hasattr(chosen_act, 'slots') and len(chosen_act.slots) > 0 and hasattr(strip, 'action_slot'):
            strip.action_slot = chosen_act.slots[0]
        track.mute = True

        for obj in new_objs:
            bpy.data.objects.remove(obj, do_unlink=True)
        purge_orphans(keep_actions)
        print(f'Bound NLA track {clip_name}: frames {chosen_act.frame_range[0]:.1f}..{chosen_act.frame_range[1]:.1f}')

    armature.animation_data.action = None
    for pb in armature.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)

    print(f'Base LOD0_High: {len(base_mesh.data.vertices)} verts, {tri_count(base_mesh)} tris')
    lod1 = create_lod_mesh(armature, base_mesh, 'LOD1_Medium', args.lod1_ratio, max_tris_if_uv_delimited=10500)
    lod2 = create_lod_mesh(armature, base_mesh, 'LOD2_Low', args.lod2_ratio, max_tris_if_uv_delimited=4200)

    os.makedirs(os.path.dirname(os.path.abspath(args.out_glb)), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in (armature, base_mesh, lod1, lod2):
        obj.select_set(True)
    bpy.context.view_layer.objects.active = armature

    bpy.ops.export_scene.gltf(
        filepath=args.out_glb,
        export_format='GLB',
        use_selection=True,
        export_skins=True,
        export_tangents=False,
        export_image_format='WEBP',
        export_image_quality=args.webp_quality,
        export_animations=True,
        export_animation_mode='NLA_TRACKS',
        export_optimize_animation_size=True,
        export_optimize_animation_keep_anim_armature=True,
        export_draco_mesh_compression_enable=False,
    )
    print(f'Exported packed GLB to {args.out_glb} ({os.path.getsize(args.out_glb) / (1024 * 1024):.2f} MB)')


if __name__ == '__main__':
    main()
