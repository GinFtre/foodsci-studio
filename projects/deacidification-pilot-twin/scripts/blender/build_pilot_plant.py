#!/usr/bin/env python3
"""
Dark-Studio Showroom Precision Industrial Model Builder for the 100 L
Interface-Intensified Deacidification Pilot Plant (Three-Motor Reactor Digital Twin).

Target runtime: Blender 4.5.10 LTS (headless)
Run:
    & "$BLENDER" --background --python scripts/blender/build_pilot_plant.py

Reads:
    docs/prompts/contracts/equipment-tree.json
    docs/prompts/contracts/ports.json

Outputs:
    assets/source/reactor_pilot_100l.blend
    public/models/reactor_pilot_100l.glb   (glTF 2.0 Y-up + built-in Draco, < 3 MB)
    public/models/manifest.json
"""

from __future__ import annotations

import hashlib
import json
import math
import struct
from pathlib import Path
from typing import Any

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector


# =============================================================================
# 1. Paths, Color Helpers & Coordinate Conversion
# =============================================================================

SCRIPT_PATH = Path(__file__).resolve()
REPO_ROOT = SCRIPT_PATH.parents[2]
CONTRACTS_DIR = REPO_ROOT / "docs" / "prompts" / "contracts"
EQUIPMENT_TREE_PATH = CONTRACTS_DIR / "equipment-tree.json"
PORTS_PATH = CONTRACTS_DIR / "ports.json"

BLEND_OUT_PATH = REPO_ROOT / "assets" / "source" / "reactor_pilot_100l.blend"
GLB_OUT_PATH = REPO_ROOT / "public" / "models" / "reactor_pilot_100l.glb"
MANIFEST_OUT_PATH = REPO_ROOT / "public" / "models" / "manifest.json"


def srgb_channel_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgb(hex_color: str) -> tuple[float, float, float]:
    h = hex_color.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return (
        srgb_channel_to_linear(r),
        srgb_channel_to_linear(g),
        srgb_channel_to_linear(b),
    )


def three_to_bl(xyz: tuple[float, float, float] | list[float]) -> Vector:
    """Convert Three.js (X east, Y up, Z south) -> Blender (X east, Y north, Z up)."""
    return Vector((float(xyz[0]), -float(xyz[2]), float(xyz[1])))


def bl_to_three(vec: Vector) -> list[float]:
    """Convert Blender (X, Y, Z) -> Three.js (X, Z, -Y)."""
    return [round(float(vec.x), 6), round(float(vec.z), 6), round(float(-vec.y), 6)]


def port_normal_to_bl_quat(normal_three: list[float]) -> Quaternion:
    """
    Return a Blender rotation quaternion such that after glTF 2.0 Y-up export,
    the node's glTF/Three.js local +Z axis aligns strictly with `normal_three`.
    """
    n_bl = three_to_bl(normal_three).normalized()
    up_axis = "X" if abs(n_bl.z) > 0.99 else "Z"
    return n_bl.to_track_quat("-Y", up_axis)


def quat_align_z(vec: Vector) -> Quaternion:
    """Return a Quaternion aligning local +Z to `vec` safely without gimbal collision."""
    n = vec.normalized()
    up_axis = "X" if abs(n.y) > 0.99 else "Y"
    return n.to_track_quat("Z", up_axis)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


# =============================================================================
# 2. Scene Initialization & Dark-Studio Metallic PBR Material Library
# =============================================================================

def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def make_pbr_material(
    name: str,
    hex_color: str,
    metallic: float,
    roughness: float,
    alpha: float = 1.0,
    double_sided: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    assert bsdf is not None
    r, g, b = hex_to_linear_rgb(hex_color)
    bsdf.inputs["Base Color"].default_value = (r, g, b, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Alpha"].default_value = alpha
    if alpha < 0.999:
        mat.blend_method = "BLEND"
    mat.use_backface_culling = not double_sided
    return mat


def create_material_library() -> dict[str, bpy.types.Material]:
    return {
        # 316L polished brushed stainless steel (crisp cold-silver dark-studio reflections)
        "ss_shell": make_pbr_material("MAT_SS316L_SHELL", "#d8e2ec", 0.90, 0.22),
        "ss_head": make_pbr_material("MAT_SS316L_HEAD", "#e2eaf3", 0.92, 0.19),
        # Satin brushed thermal jacket steel (distinct mid-tone metallic step)
        "ss_jacket": make_pbr_material("MAT_SS316L_JACKET", "#94a3b8", 0.86, 0.28),
        # Polished copper / warm-gold thermal heating coil (hero visual focal point in cutaway)
        "coil_copper": make_pbr_material("MAT_HEATING_COIL", "#d97706", 0.88, 0.25),
        # Carbon steel / titanium-gray flanges, skirts, gussets, legs, sight frames
        "flange_steel": make_pbr_material("MAT_CARBON_FLANGE", "#475569", 0.78, 0.44),
        # High-tensile dark alloy bolts & fasteners
        "bolt_dark": make_pbr_material("MAT_BOLT_DARK", "#1e293b", 0.82, 0.34),
        "gasket": make_pbr_material("MAT_GASKET_GRAPHITE", "#111827", 0.12, 0.76),
        # Dual-tone obsidian blue / obsidian black motor paint
        "motor_std": make_pbr_material("MAT_MOTOR_STD", "#1e293b", 0.34, 0.34),
        "motor_shear": make_pbr_material("MAT_MOTOR_SHEAR", "#172554", 0.36, 0.30),
        "motor_dark": make_pbr_material("MAT_MOTOR_OBSIDIAN", "#0f172a", 0.28, 0.38),
        # Electropolished bright silver internals, shafts, impellers, coupling guards, seal cups
        "internals": make_pbr_material("MAT_INTERNALS_POLISHED", "#e6eef6", 0.94, 0.16),
        # Precision instrument & PSV safety red accent
        "probe_red": make_pbr_material("MAT_PROBE_ACCENT", "#dc2626", 0.30, 0.32),
        # Refined industrial amber-gold safety accent (narrow bund trim & guardrail accent)
        "safety_yellow": make_pbr_material("MAT_SAFETY_YELLOW", "#d97706", 0.24, 0.38),
        # Dark graphite skid structure & anti-slip metallic grate deck
        "skid_deck": make_pbr_material("MAT_SKID_DECK", "#26303d", 0.74, 0.42),
        "skid_frame": make_pbr_material("MAT_SKID_FRAME", "#18202b", 0.76, 0.46),
        "cabinet_body": make_pbr_material("MAT_CABINET_ENCLOSURE", "#334155", 0.56, 0.38),
        # High-clarity borosilicate sight glass
        "glass": make_pbr_material(
            "MAT_BOROSILICATE_GLASS", "#d4f1ff", 0.06, 0.04, alpha=0.20, double_sided=True
        ),
        # Process liquids
        "liq_gold": make_pbr_material("MAT_LIQ_GOLD_OIL", "#eab308", 0.05, 0.14),
        "liq_emulsion": make_pbr_material("MAT_LIQ_EMULSION", "#d97706", 0.05, 0.18),
        "liq_enzyme": make_pbr_material("MAT_LIQ_ENZYME", "#7c3f18", 0.05, 0.22),
        "liq_condensate": make_pbr_material("MAT_LIQ_CONDENSATE", "#38bdf8", 0.04, 0.10, alpha=0.72),
        "liq_interface": make_pbr_material("MAT_LIQ_INTERFACE", "#fde68a", 0.04, 0.18, alpha=0.68),
    }


# =============================================================================
# 3. Node Metadata (extras) & Object Creation Helpers
# =============================================================================

EXPLICIT_EXTRAS_PATCH: dict[str, dict[str, Any]] = {}


def set_node_extras(
    obj: bpy.types.Object,
    *,
    equipment_id: str | None = None,
    layer: str | None = None,
    set_null_layer: bool = False,
    movable_axis: str | None = None,
    port_id: str | None = None,
    subpart_label: str | None = None,
    tag_id: str | None = None,
    explode_offset: list[float] | None = None,
    non_pickable: bool = False,
    description: str | None = None,
) -> None:
    patch: dict[str, Any] = {}
    if equipment_id is not None:
        obj["equipmentId"] = equipment_id
    elif set_null_layer:
        patch["equipmentId"] = None

    if layer is not None:
        obj["layer"] = layer
    elif set_null_layer:
        patch["layer"] = None

    if movable_axis is not None:
        obj["movableAxis"] = movable_axis
    if port_id is not None:
        obj["portId"] = port_id
    if subpart_label is not None:
        obj["subpartLabel"] = subpart_label
    if tag_id is not None:
        obj["tagId"] = tag_id
    if explode_offset is not None:
        obj["explodeOffset"] = [float(v) for v in explode_offset]
    if non_pickable:
        obj["nonPickable"] = True
        patch["nonPickable"] = True
    if description is not None:
        obj["description"] = description

    if patch:
        EXPLICIT_EXTRAS_PATCH[obj.name] = patch


def create_empty(
    name: str,
    location_bl: Vector = Vector((0.0, 0.0, 0.0)),
    rotation_quat: Quaternion | None = None,
    parent: bpy.types.Object | None = None,
    display_size: float = 0.15,
) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "ARROWS"
    obj.empty_display_size = display_size
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location_bl
    if rotation_quat is not None:
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = rotation_quat
    obj.scale = (1.0, 1.0, 1.0)
    if parent is not None:
        obj.parent = parent
    return obj


def finalize_bmesh_to_object(
    bm: bmesh.types.BMesh,
    name: str,
    materials: list[bpy.types.Material],
    location_bl: Vector = Vector((0.0, 0.0, 0.0)),
    parent: bpy.types.Object | None = None,
    sharp_angle_deg: float = 32.0,
) -> bpy.types.Object:
    """
    Finalize a BMesh into a clean manifold Mesh object with outward normals,
    clean UVs, smooth shading on curved surfaces, and sharp edge splits across machined creases.
    """
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()

    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * 0.5 + 0.5, co.y * 0.5 + 0.5)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * 0.5 + 0.5, co.z * 0.5 + 0.5)
            else:
                loop[uv_layer].uv = (co.x * 0.5 + 0.5, co.z * 0.5 + 0.5)

    sharp_rad = math.radians(sharp_angle_deg)
    sharp_edges = [
        e for e in bm.edges
        if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > sharp_rad
    ]
    if sharp_edges:
        bmesh.ops.split_edges(bm, edges=sharp_edges)

    for f in bm.faces:
        f.smooth = True

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    for m in materials:
        mesh.materials.append(m)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location_bl
    obj.scale = (1.0, 1.0, 1.0)
    if parent is not None:
        obj.parent = parent
    return obj


# =============================================================================
# 4. High-Subdivision Precision BMesh Primitives (Beveled Industrial Quality)
# =============================================================================

def _assign_mat(faces: list[bmesh.types.BMFace], mat_idx: int) -> None:
    for f in faces:
        f.material_index = mat_idx


def add_cylinder(
    bm: bmesh.types.BMesh,
    center: Vector,
    radius_bottom: float,
    radius_top: float,
    height: float,
    segs: int = 32,
    mat_idx: int = 0,
    axis_quat: Quaternion | None = None,
    cap_ends: bool = True,
) -> None:
    rot = axis_quat.to_matrix().to_4x4() if axis_quat is not None else Matrix.Identity(4)
    mat = Matrix.Translation(center) @ rot
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segs,
        radius1=radius_bottom,
        radius2=radius_top,
        depth=height,
        matrix=mat,
    )
    verts = set(ret["verts"])
    faces = [f for f in bm.faces if all(v in verts for v in f.verts)]
    _assign_mat(faces, mat_idx)


def add_chamfered_disc(
    bm: bmesh.types.BMesh,
    center: Vector,
    radius: float,
    height: float,
    chamfer: float = 0.004,
    segs: int = 48,
    mat_idx: int = 0,
    axis_quat: Quaternion | None = None,
) -> None:
    """Machined cylindrical disc with crisp 45-degree chamfered top & bottom rims for dark-studio specular edge catch."""
    ch = min(chamfer, height * 0.3, radius * 0.15)
    if ch < 1e-4:
        add_cylinder(bm, center, radius, radius, height, segs=segs, mat_idx=mat_idx, axis_quat=axis_quat)
        return

    rot = axis_quat.to_matrix().to_4x4() if axis_quat is not None else Matrix.Identity(4)
    xform = Matrix.Translation(center) @ rot
    hz = height * 0.5
    profile = [
        (radius - ch, -hz),
        (radius, -hz + ch),
        (radius, hz - ch),
        (radius - ch, hz),
    ]
    rings: list[list[bmesh.types.BMVert]] = []
    for r, z in profile:
        ring: list[bmesh.types.BMVert] = []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            ring.append(bm.verts.new(xform @ Vector((r * math.cos(ang), r * math.sin(ang), z))))
        rings.append(ring)

    faces: list[bmesh.types.BMFace] = []
    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        for i in range(segs):
            j = (i + 1) % segs
            faces.append(bm.faces.new((r0[i], r0[j], r1[j], r1[i])))

    c_bot = bm.verts.new(xform @ Vector((0, 0, -hz)))
    c_top = bm.verts.new(xform @ Vector((0, 0, hz)))
    for i in range(segs):
        j = (i + 1) % segs
        faces.append(bm.faces.new((rings[0][j], rings[0][i], c_bot)))
        faces.append(bm.faces.new((rings[-1][i], rings[-1][j], c_top)))
    _assign_mat(faces, mat_idx)


def add_box(
    bm: bmesh.types.BMesh,
    center: Vector,
    size_xyz: tuple[float, float, float],
    mat_idx: int = 0,
    rot_euler: Euler | None = None,
) -> None:
    rot = rot_euler.to_matrix().to_4x4() if rot_euler is not None else Matrix.Identity(4)
    scale_m = Matrix.Diagonal((size_xyz[0], size_xyz[1], size_xyz[2], 1.0))
    mat = Matrix.Translation(center) @ rot @ scale_m
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = set(ret["verts"])
    faces = [f for f in bm.faces if all(v in verts for v in f.verts)]
    _assign_mat(faces, mat_idx)


def add_arc_shell(
    bm: bmesh.types.BMesh,
    r_inner: float,
    r_outer: float,
    z_bot: float,
    z_top: float,
    deg_start: float,
    deg_end: float,
    segs: int = 48,
    mat_idx: int = 0,
    center_xy: tuple[float, float] = (0.0, 0.0),
    chamfer: float = 0.004,
) -> None:
    """
    Build a solid thick-walled cylindrical arc shell with chamfered top & bottom outer edges
    so dark-studio lighting catches crisp metallic highlights along every shell seam.
    """
    cx, cy = center_xy
    span = deg_end - deg_start
    full_circle = abs(abs(span) - 360.0) < 1e-4
    n_pts = segs if full_circle else segs + 1
    ch = min(chamfer, (r_outer - r_inner) * 0.28, (z_top - z_bot) * 0.15)

    # 6-point cross-section loop (counter-clockwise in (r, z)):
    # (r_in, z_bot) -> (r_out-ch, z_bot) -> (r_out, z_bot+ch) -> (r_out, z_top-ch) -> (r_out-ch, z_top) -> (r_in, z_top)
    if ch > 1e-4:
        prof = [
            (r_inner, z_bot),
            (r_outer - ch, z_bot),
            (r_outer, z_bot + ch),
            (r_outer, z_top - ch),
            (r_outer - ch, z_top),
            (r_inner, z_top),
        ]
    else:
        prof = [
            (r_inner, z_bot),
            (r_outer, z_bot),
            (r_outer, z_top),
            (r_inner, z_top),
        ]
    m = len(prof)

    # rings[i][p] = vertex at angular step i, profile vertex p
    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(n_pts):
        t = i / segs
        ang = math.radians(deg_start + span * t)
        ca, sa = math.cos(ang), math.sin(ang)
        rings.append([bm.verts.new((cx + r * ca, cy + r * sa, z)) for r, z in prof])

    faces: list[bmesh.types.BMFace] = []
    for i in range(segs):
        j = (i + 1) % n_pts
        for p in range(m):
            pn = (p + 1) % m
            faces.append(bm.faces.new((rings[i][p], rings[j][p], rings[j][pn], rings[i][pn])))

    if not full_circle:
        faces.append(bm.faces.new(rings[0]))
        faces.append(bm.faces.new(list(reversed(rings[-1]))))

    _assign_mat(faces, mat_idx)


def add_elliptical_head(
    bm: bmesh.types.BMesh,
    r_outer: float,
    thickness: float,
    straight_h: float,
    crown_h: float,
    z_base: float,
    is_bottom: bool = False,
    segs: int = 56,
    rings: int = 14,
    mat_idx: int = 0,
    center_xy: tuple[float, float] = (0.0, 0.0),
) -> None:
    """High-subdivision 2:1 standard elliptical dished head with smooth knuckle & straight flange skirt."""
    cx, cy = center_xy
    sign = -1.0 if is_bottom else 1.0

    profile: list[tuple[float, float]] = [(r_outer, z_base)]
    if straight_h > 1e-4:
        profile.append((r_outer, z_base + sign * straight_h))
    z_knuckle = z_base + sign * straight_h
    for k in range(1, rings):
        phi = (math.pi / 2.0) * (k / rings)
        r = r_outer * math.cos(phi)
        z = z_knuckle + sign * crown_h * math.sin(phi)
        profile.append((max(r, 0.005), z))
    apex_z = z_knuckle + sign * crown_h

    ring_verts: list[list[bmesh.types.BMVert]] = []
    for r, z in profile:
        ring: list[bmesh.types.BMVert] = []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            ring.append(bm.verts.new((cx + r * math.cos(ang), cy + r * math.sin(ang), z)))
        ring_verts.append(ring)

    apex_v = bm.verts.new((cx, cy, apex_z))
    base_center_v = bm.verts.new((cx, cy, z_base))

    faces: list[bmesh.types.BMFace] = []
    for k in range(len(ring_verts) - 1):
        r0 = ring_verts[k]
        r1 = ring_verts[k + 1]
        for i in range(segs):
            j = (i + 1) % segs
            quad = (r0[i], r0[j], r1[j], r1[i]) if not is_bottom else (r0[j], r0[i], r1[i], r1[j])
            faces.append(bm.faces.new(quad))

    last_ring = ring_verts[-1]
    for i in range(segs):
        j = (i + 1) % segs
        tri = (last_ring[i], last_ring[j], apex_v) if not is_bottom else (last_ring[j], last_ring[i], apex_v)
        faces.append(bm.faces.new(tri))

    first_ring = ring_verts[0]
    for i in range(segs):
        j = (i + 1) % segs
        tri = (first_ring[j], first_ring[i], base_center_v) if not is_bottom else (first_ring[i], first_ring[j], base_center_v)
        faces.append(bm.faces.new(tri))

    _assign_mat(faces, mat_idx)


def add_conical_bottom(
    bm: bmesh.types.BMesh,
    r_top: float,
    r_bot: float,
    z_top: float,
    z_bot: float,
    segs: int = 56,
    mat_idx: int = 0,
    center_xy: tuple[float, float] = (0.0, 0.0),
) -> None:
    cx, cy = center_xy
    z_mid = 0.5 * (z_top + z_bot)
    add_cylinder(
        bm,
        Vector((cx, cy, z_mid)),
        radius_bottom=r_bot,
        radius_top=r_top,
        height=abs(z_top - z_bot),
        segs=segs,
        mat_idx=mat_idx,
    )


def add_bolted_flange(
    bm: bmesh.types.BMesh,
    face_center: Vector,
    outward_normal: Vector,
    pipe_r: float,
    flange_r: float | None = None,
    thickness: float = 0.028,
    bolt_count: int = 8,
    bolt_r: float = 0.009,
    mat_flange: int = 1,
    mat_bolt: int = 2,
    mat_gasket: int | None = None,
    paired: bool = False,
    segs: int = 36,
) -> None:
    """Machined beveled ASME/DIN bolted flange with raised face, spiral gasket & hex bolt/nut array."""
    n = outward_normal.normalized()
    q = quat_align_z(n)
    f_r = flange_r if flange_r is not None else max(pipe_r * 1.65, pipe_r + 0.044)
    bolt_circle_r = 0.5 * (pipe_r + f_r) + 0.006

    c1 = face_center - n * (thickness * 0.5)
    add_chamfered_disc(bm, c1, f_r, thickness, chamfer=min(0.005, thickness * 0.2), segs=segs, mat_idx=mat_flange, axis_quat=q)

    rf_r = pipe_r + (f_r - pipe_r) * 0.42
    add_cylinder(bm, face_center - n * 0.0015, rf_r, rf_r, 0.003, segs=segs, mat_idx=mat_flange, axis_quat=q)

    if mat_gasket is not None and paired:
        add_cylinder(bm, face_center, rf_r * 0.98, rf_r * 0.98, 0.006, segs=segs, mat_idx=mat_gasket, axis_quat=q)
        c2 = face_center + n * (thickness * 0.5 + 0.004)
        add_chamfered_disc(bm, c2, f_r, thickness, chamfer=min(0.005, thickness * 0.2), segs=segs, mat_idx=mat_flange, axis_quat=q)

    rot_m = q.to_matrix()
    bolt_len = thickness * (2.55 if paired else 1.50)
    bolt_center_offset = n * (0.002 if paired else -thickness * 0.5)
    for i in range(bolt_count):
        ang = 2.0 * math.pi * i / bolt_count
        local_off = Vector((bolt_circle_r * math.cos(ang), bolt_circle_r * math.sin(ang), 0.0))
        b_pos = face_center + rot_m @ local_off + bolt_center_offset
        # Threaded stud + top/bottom hex nuts
        add_cylinder(bm, b_pos, bolt_r * 0.65, bolt_r * 0.65, bolt_len, segs=8, mat_idx=mat_bolt, axis_quat=q)
        nut_off = bolt_len * 0.34
        add_cylinder(bm, b_pos + n * nut_off, bolt_r * 1.15, bolt_r * 1.15, bolt_r * 1.1, segs=6, mat_idx=mat_bolt, axis_quat=q)
        if paired:
            add_cylinder(bm, b_pos - n * nut_off, bolt_r * 1.15, bolt_r * 1.15, bolt_r * 1.1, segs=6, mat_idx=mat_bolt, axis_quat=q)


def add_nozzle_with_flange(
    bm: bmesh.types.BMesh,
    p_shell: Vector,
    p_port: Vector,
    pipe_d: float,
    mat_pipe: int = 0,
    mat_flange: int = 1,
    mat_bolt: int = 2,
    bolt_count: int = 8,
) -> None:
    delta = p_port - p_shell
    length = delta.length
    if length < 1e-4:
        return
    n = delta.normalized()
    q = quat_align_z(n)
    pipe_r = pipe_d * 0.5
    mid = p_shell + delta * 0.5
    add_cylinder(bm, mid, pipe_r, pipe_r, length, segs=28, mat_idx=mat_pipe, axis_quat=q)
    # Beveled weld reinforcing pad collar
    pad_pos = p_shell + n * min(0.024, length * 0.24)
    add_chamfered_disc(bm, pad_pos, pipe_r * 1.34, 0.026, chamfer=0.005, segs=28, mat_idx=mat_flange, axis_quat=q)
    add_bolted_flange(
        bm,
        p_port,
        n,
        pipe_r=pipe_r,
        thickness=0.024,
        bolt_count=bolt_count,
        bolt_r=max(0.007, pipe_r * 0.14),
        mat_flange=mat_flange,
        mat_bolt=mat_bolt,
        segs=32,
    )


def add_lifting_lugs(
    bm: bmesh.types.BMesh,
    r_pos: float,
    z_base: float,
    mat_idx: int = 1,
    center_xy: tuple[float, float] = (0.0, 0.0),
) -> None:
    """Add twin forged industrial lifting lugs (吊耳) symmetrically on vessel top dome."""
    cx, cy = center_xy
    for ang_deg in (0.0, 180.0):
        ang = math.radians(ang_deg)
        lx = cx + r_pos * math.cos(ang)
        ly = cy + r_pos * math.sin(ang)
        # Base pad + upright lug plate + eye pin boss
        add_box(bm, Vector((lx, ly, z_base + 0.01)), (0.11, 0.06, 0.022), mat_idx=mat_idx, rot_euler=Euler((0, 0, ang)))
        add_box(bm, Vector((lx, ly, z_base + 0.075)), (0.075, 0.018, 0.11), mat_idx=mat_idx, rot_euler=Euler((0, 0, ang)))
        q_y = quat_align_z(Vector((-math.sin(ang), math.cos(ang), 0.0)))
        add_cylinder(bm, Vector((lx, ly, z_base + 0.11)), 0.024, 0.024, 0.026, segs=16, mat_idx=mat_idx, axis_quat=q_y)


def add_manway_cover_assembly(
    bm: bmesh.types.BMesh,
    center_bl: Vector,
    normal_bl: Vector,
    radius: float,
    mat_neck: int = 0,
    mat_flange: int = 1,
    mat_bolt: int = 2,
    mat_glass: int | None = None,
    bolt_count: int = 12,
) -> None:
    """Bolted industrial quick-opening manway cover with swing-bolt flange, sight-glass lens & T-handle."""
    n = normal_bl.normalized()
    q = quat_align_z(n)
    rot_m = q.to_matrix()
    # Neck cylinder
    add_cylinder(bm, center_bl - n * 0.055, radius, radius, 0.11, segs=36, mat_idx=mat_neck, axis_quat=q)
    # Paired heavy bolted manway flange
    add_bolted_flange(
        bm,
        center_bl,
        n,
        pipe_r=radius,
        flange_r=radius + 0.055,
        thickness=0.024,
        bolt_count=bolt_count,
        bolt_r=0.0085,
        mat_flange=mat_flange,
        mat_bolt=mat_bolt,
        paired=True,
        segs=36,
    )
    # Domed blind cover cap
    add_chamfered_disc(bm, center_bl + n * 0.036, radius + 0.032, 0.022, chamfer=0.006, segs=36, mat_idx=mat_neck, axis_quat=q)
    # Optional central sight-glass port inside manway lid
    if mat_glass is not None:
        add_chamfered_disc(bm, center_bl + n * 0.050, radius * 0.46, 0.014, chamfer=0.003, segs=24, mat_idx=mat_flange, axis_quat=q)
        add_cylinder(bm, center_bl + n * 0.056, radius * 0.36, radius * 0.36, 0.006, segs=24, mat_idx=mat_glass, axis_quat=q)
    # Ergonomic stainless grab handle + hinge knuckle
    for sx in (-1.0, 1.0):
        post_p = center_bl + rot_m @ Vector((sx * radius * 0.56, 0.0, 0.072))
        add_cylinder(bm, post_p, 0.009, 0.009, 0.055, segs=10, mat_idx=mat_bolt, axis_quat=q)
    q_bar = quat_align_z(rot_m @ Vector((1.0, 0.0, 0.0)))
    bar_p = center_bl + rot_m @ Vector((0.0, 0.0, 0.098))
    add_cylinder(bm, bar_p, 0.011, 0.011, radius * 1.24, segs=12, mat_idx=mat_bolt, axis_quat=q_bar)
    # Hinge knuckle on rear edge
    hinge_p = center_bl + rot_m @ Vector((0.0, radius + 0.048, 0.022))
    add_box(bm, hinge_p, (0.06, 0.04, 0.042), mat_idx=mat_flange, rot_euler=q.to_euler())


def add_swept_tube(
    bm: bmesh.types.BMesh,
    points: list[Vector],
    tube_r: float,
    tube_segs: int = 16,
    mat_idx: int = 0,
    cap_ends: bool = True,
) -> None:
    """Sweep a smooth circular tube along a 3D polyline with parallel-transport frames (zero twist)."""
    assert len(points) >= 2
    rings: list[list[bmesh.types.BMVert]] = []
    tangents: list[Vector] = []
    for i in range(len(points)):
        if i == 0:
            t = (points[1] - points[0]).normalized()
        elif i == len(points) - 1:
            t = (points[-1] - points[-2]).normalized()
        else:
            t = (points[i + 1] - points[i - 1]).normalized()
        tangents.append(t)

    # Initial frame
    t0 = tangents[0]
    ref = Vector((0, 0, 1)) if abs(t0.z) < 0.9 else Vector((1, 0, 0))
    n_vec = t0.cross(ref).normalized()
    b_vec = t0.cross(n_vec).normalized()

    for i, pt in enumerate(points):
        ti = tangents[i]
        if i > 0:
            rot_q = tangents[i - 1].rotation_difference(ti)
            n_vec = (rot_q @ n_vec).normalized()
            b_vec = ti.cross(n_vec).normalized()
        ring: list[bmesh.types.BMVert] = []
        for k in range(tube_segs):
            phi = 2.0 * math.pi * k / tube_segs
            v_pos = pt + (n_vec * math.cos(phi) + b_vec * math.sin(phi)) * tube_r
            ring.append(bm.verts.new(v_pos))
        rings.append(ring)

    faces: list[bmesh.types.BMFace] = []
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(tube_segs):
            kn = (k + 1) % tube_segs
            faces.append(bm.faces.new((r0[k], r0[kn], r1[kn], r1[k])))
    if cap_ends:
        faces.append(bm.faces.new(list(reversed(rings[0]))))
        faces.append(bm.faces.new(rings[-1]))
    _assign_mat(faces, mat_idx)


def add_helical_coil(
    bm: bmesh.types.BMesh,
    center_xy: tuple[float, float],
    r_helix: float,
    tube_r: float,
    z_start: float,
    z_end: float,
    turns: float,
    segs_per_turn: int = 24,
    tube_segs: int = 10,
    mat_idx: int = 0,
) -> None:
    cx, cy = center_xy
    total_steps = max(int(turns * segs_per_turn), 16)
    pts: list[Vector] = []
    for s in range(total_steps + 1):
        t = s / total_steps
        ang = 2.0 * math.pi * turns * t
        z = z_start + (z_end - z_start) * t
        pts.append(Vector((cx + r_helix * math.cos(ang), cy + r_helix * math.sin(ang), z)))
    add_swept_tube(bm, pts, tube_r=tube_r, tube_segs=tube_segs, mat_idx=mat_idx)


def add_arc_coil_tiers(
    bm: bmesh.types.BMesh,
    center_xy: tuple[float, float],
    r_helix: float,
    tube_r: float,
    z_start: float,
    z_end: float,
    turns: int,
    deg_start: float,
    deg_end: float,
    segs_per_arc: int = 28,
    tube_segs: int = 12,
    mat_idx: int = 0,
    add_manifolds: bool = True,
) -> None:
    """
    Build multi-tier curved copper heating coils strictly within [deg_start, deg_end],
    joined by vertical header manifolds at both angular ends so cutaway openings stay 100% clear.
    """
    cx, cy = center_xy
    span_rad = math.radians(deg_end - deg_start)
    start_rad = math.radians(deg_start)
    dz = (z_end - z_start) / max(turns - 1, 1)

    for tier in range(turns):
        z_tier = z_start + tier * dz
        pts: list[Vector] = []
        for s in range(segs_per_arc + 1):
            t = s / segs_per_arc
            ang = start_rad + span_rad * t
            z = z_tier + (dz * 0.35 * t)
            pts.append(Vector((cx + r_helix * math.cos(ang), cy + r_helix * math.sin(ang), z)))
        add_swept_tube(bm, pts, tube_r=tube_r, tube_segs=tube_segs, mat_idx=mat_idx)

    if add_manifolds:
        h_man = (z_end - z_start) + dz * 0.55
        z_mid = 0.5 * (z_start + z_end) + dz * 0.15
        for deg in (deg_start, deg_end):
            ang = math.radians(deg)
            mx, my = cx + r_helix * math.cos(ang), cy + r_helix * math.sin(ang)
            add_cylinder(bm, Vector((mx, my, z_mid)), tube_r * 1.22, tube_r * 1.22, h_man, segs=14, mat_idx=mat_idx)


def add_support_legs_mesh(
    name: str,
    parent: bpy.types.Object,
    ring_r: float,
    leg_r: float,
    z_top: float,
    mats: dict[str, bpy.types.Material],
    equipment_id: str,
    subpart_label: str,
    count: int = 4,
    with_brace_ring: bool = False,
) -> bpy.types.Object:
    bm = bmesh.new()
    # mat 0 = flange_steel, mat 1 = bolt_dark, mat 2 = internals (machined washer accents)
    for i in range(count):
        ang = math.radians(45.0 + i * (360.0 / count))
        ca, sa = math.cos(ang), math.sin(ang)
        lx, ly = ring_r * ca, ring_r * sa
        # Heavy tubular steel leg + machined top cap + weld collar
        add_cylinder(bm, Vector((lx, ly, z_top * 0.5)), leg_r, leg_r, z_top, segs=24, mat_idx=0)
        add_chamfered_disc(bm, Vector((lx, ly, z_top + 0.01)), leg_r * 1.12, 0.022, chamfer=0.004, segs=24, mat_idx=0)
        # Beveled square anchor baseplate sitting flush at z=0
        bp_size = leg_r * 3.8
        add_box(bm, Vector((lx, ly, 0.015)), (bp_size, bp_size, 0.030), mat_idx=0, rot_euler=Euler((0, 0, ang)))
        # Base foot collar gussets
        add_box(bm, Vector((lx, ly, 0.055)), (bp_size * 0.72, 0.016, 0.06), mat_idx=0, rot_euler=Euler((0, 0, ang)))
        add_box(bm, Vector((lx, ly, 0.055)), (0.016, bp_size * 0.72, 0.06), mat_idx=0, rot_euler=Euler((0, 0, ang)))
        # 4 hex anchor bolts with silver washers per baseplate
        boff = bp_size * 0.35
        for sx in (-1, 1):
            for sy in (-1, 1):
                off = Euler((0, 0, ang)).to_matrix() @ Vector((sx * boff, sy * boff, 0.036))
                add_cylinder(bm, Vector((lx, ly, 0.0)) + off, 0.015, 0.015, 0.006, segs=12, mat_idx=2)
                add_cylinder(bm, Vector((lx, ly, 0.0)) + off + Vector((0, 0, 0.010)), 0.011, 0.011, 0.022, segs=6, mat_idx=1)
        # Dual twin triangular skirt gusset stiffeners connecting leg top inward to vessel wall
        for g_lat in (-leg_r * 0.65, leg_r * 0.65):
            perp = Vector((-sa, ca, 0.0)) * g_lat
            gusset_c = Vector(((ring_r - leg_r * 1.15) * ca, (ring_r - leg_r * 1.15) * sa, z_top - 0.15)) + perp
            add_box(
                bm,
                gusset_c,
                (leg_r * 2.35, 0.018, 0.28),
                mat_idx=0,
                rot_euler=Euler((0.0, 0.0, ang)),
            )

    if with_brace_ring:
        z_ring = 0.28
        for i in range(count):
            a0 = math.radians(45.0 + i * (360.0 / count))
            a1 = math.radians(45.0 + ((i + 1) % count) * (360.0 / count))
            p0 = Vector((ring_r * math.cos(a0), ring_r * math.sin(a0), z_ring))
            p1 = Vector((ring_r * math.cos(a1), ring_r * math.sin(a1), z_ring))
            d = p1 - p0
            q = quat_align_z(d)
            add_cylinder(bm, 0.5 * (p0 + p1), 0.026, 0.026, d.length, segs=16, mat_idx=0, axis_quat=q)

    obj = finalize_bmesh_to_object(
        bm, name, [mats["flange_steel"], mats["bolt_dark"], mats["internals"]], parent=parent
    )
    set_node_extras(obj, equipment_id=equipment_id, layer="shell", subpart_label=subpart_label)
    return obj


def create_industrial_motor(
    name: str,
    parent: bpy.types.Object,
    base_pos_three: tuple[float, float, float],
    scale: float,
    mats: dict[str, bpy.types.Material],
    equipment_id: str,
    subpart_label: str,
    is_high_shear: bool = False,
    has_gearbox: bool = False,
    tag_id: str | None = None,
) -> bpy.types.Object:
    """
    Showroom-grade vertical TEFC explosion-proof motor assembly:
      - Beveled mounting flange + bright silver mechanical seal cooling cup & flush port
      - Open lantern stool with 4 columns + bright silver shaft coupling guard
      - Optional ribbed gearbox reducer housing (obsidian black)
      - Dual-tone obsidian blue/black stator barrel with 20 radial cooling fins
      - Side explosion-proof terminal junction box (bolted cover + silver cable gland)
      - Real vented top cooling fan cowl (concentric grille rings + radial ribs) + lifting eyebolt
    """
    bm = bmesh.new()
    # mat 0: primary motor paint (obsidian blue/slate), mat 1: motor_dark (#0f172a),
    # mat 2: flange_steel (#475569), mat 3: bolt_dark, mat 4: internals (bright silver)
    s = scale

    # 1. Mounting flange on vessel head
    add_bolted_flange(
        bm,
        Vector((0, 0, 0.028 * s)),
        Vector((0, 0, 1)),
        pipe_r=0.11 * s,
        flange_r=0.195 * s,
        thickness=0.028 * s,
        bolt_count=8,
        bolt_r=0.0085 * s,
        mat_flange=2,
        mat_bolt=3,
        segs=32,
    )
    z_cur = 0.028 * s

    # 2. Bright silver mechanical seal cooling cup + flush collar + open lantern stool + silver coupling guard
    lantern_h = 0.175 * s
    # Mechanical seal cooling cup sitting right above mounting flange
    add_chamfered_disc(bm, Vector((0, 0, z_cur + 0.036 * s)), 0.092 * s, 0.072 * s, chamfer=0.006 * s, segs=28, mat_idx=4)
    # Seal flush coolant port stub on right side (+X)
    q_x = quat_align_z(Vector((1, 0, 0)))
    add_cylinder(bm, Vector((0.105 * s, 0, z_cur + 0.038 * s)), 0.014 * s, 0.014 * s, 0.045 * s, segs=12, mat_idx=4, axis_quat=q_x)
    # Bright silver cylindrical shaft coupling guard in upper half of lantern
    add_chamfered_disc(bm, Vector((0, 0, z_cur + 0.118 * s)), 0.068 * s, 0.088 * s, chamfer=0.005 * s, segs=24, mat_idx=4)
    # Rotating shaft core
    add_cylinder(bm, Vector((0, 0, z_cur + lantern_h * 0.5)), 0.036 * s, 0.036 * s, lantern_h, segs=16, mat_idx=4)
    # 4 heavy lantern support columns
    for k in range(4):
        ang = math.radians(45 + 90 * k)
        px, py = 0.138 * s * math.cos(ang), 0.138 * s * math.sin(ang)
        add_cylinder(bm, Vector((px, py, z_cur + lantern_h * 0.5)), 0.017 * s, 0.017 * s, lantern_h, segs=12, mat_idx=2)
    z_cur += lantern_h
    add_chamfered_disc(bm, Vector((0, 0, z_cur + 0.016 * s)), 0.172 * s, 0.032 * s, chamfer=0.005 * s, segs=32, mat_idx=2)
    z_cur += 0.032 * s

    # 3. Optional planetary/helical gearbox reducer (obsidian black housing + 12 cooling ribs)
    if has_gearbox:
        gb_h = 0.18 * s
        add_chamfered_disc(bm, Vector((0, 0, z_cur + gb_h * 0.5)), 0.184 * s, gb_h, chamfer=0.008 * s, segs=32, mat_idx=1)
        for k in range(12):
            ang = math.radians(k * 30)
            rx, ry = 0.186 * s * math.cos(ang), 0.186 * s * math.sin(ang)
            add_box(bm, Vector((rx, ry, z_cur + gb_h * 0.5)), (0.026 * s, 0.012 * s, gb_h * 0.82), mat_idx=2, rot_euler=Euler((0, 0, ang)))
        z_cur += gb_h

    # 4. Dual-tone TEFC Stator barrel with 20 sharp longitudinal cooling fins
    body_r = 0.158 * s
    body_h = 0.37 * s
    body_z = z_cur + body_h * 0.5
    # Lower end-bell collar (obsidian black)
    add_chamfered_disc(bm, Vector((0, 0, z_cur + 0.025 * s)), body_r * 1.04, 0.05 * s, chamfer=0.006 * s, segs=36, mat_idx=1)
    # Main finned stator barrel (obsidian royal blue / slate)
    add_cylinder(bm, Vector((0, 0, body_z)), body_r, body_r, body_h, segs=36, mat_idx=0)
    for k in range(20):
        ang = 2.0 * math.pi * k / 20
        fx, fy = (body_r + 0.015 * s) * math.cos(ang), (body_r + 0.015 * s) * math.sin(ang)
        add_box(
            bm,
            Vector((fx, fy, body_z)),
            (0.030 * s, 0.008 * s, body_h * 0.86),
            mat_idx=0,
            rot_euler=Euler((0.0, 0.0, ang)),
        )

    # Side explosion-proof terminal junction box (front-facing -Y = Three.js +Z)
    jb_y = -(body_r + 0.052 * s)
    add_box(bm, Vector((0.0, jb_y, body_z - 0.01 * s)), (0.115 * s, 0.072 * s, 0.125 * s), mat_idx=1)
    # Flanged lid + 4 corner bolts + bright silver armored cable gland
    add_box(bm, Vector((0.0, jb_y - 0.042 * s, body_z - 0.01 * s)), (0.128 * s, 0.016 * s, 0.138 * s), mat_idx=2)
    q_ny = quat_align_z(Vector((0, -1, 0)))
    for sx in (-0.048, 0.048):
        for sz in (-0.052, 0.052):
            add_cylinder(bm, Vector((sx * s, jb_y - 0.054 * s, body_z - 0.01 * s + sz * s)), 0.006 * s, 0.006 * s, 0.012 * s, segs=6, mat_idx=4, axis_quat=q_ny)
    add_cylinder(bm, Vector((0.075 * s, jb_y, body_z - 0.035 * s)), 0.016 * s, 0.016 * s, 0.055 * s, segs=12, mat_idx=4, axis_quat=q_x)
    z_cur += body_h

    # 5. Vented Top Cooling Fan Cowl (tapered hood + concentric grille rings + radial louver ribs + lifting eyebolt)
    cowl_h = 0.145 * s
    add_cylinder(bm, Vector((0, 0, z_cur + cowl_h * 0.5)), body_r * 1.05, body_r * 0.92, cowl_h, segs=36, mat_idx=1)
    z_top_cowl = z_cur + cowl_h
    # Recessed dark intake core
    add_cylinder(bm, Vector((0, 0, z_top_cowl - 0.008 * s)), body_r * 0.84, body_r * 0.84, 0.018 * s, segs=32, mat_idx=3)
    # 3 concentric bright silver grille rings
    for gr_ratio in (0.35, 0.58, 0.80):
        gr_r = body_r * gr_ratio
        add_arc_shell(bm, gr_r - 0.007 * s, gr_r + 0.007 * s, z_top_cowl - 0.002 * s, z_top_cowl + 0.014 * s, 0.0, 360.0, segs=32, mat_idx=4, chamfer=0.001)
    # 6 radial louver spokes across top fan grille
    for k in range(6):
        ang = math.radians(k * 30)
        add_box(bm, Vector((0, 0, z_top_cowl + 0.008 * s)), (body_r * 1.66, 0.009 * s, 0.012 * s), mat_idx=4, rot_euler=Euler((0, 0, ang)))
    # Center forged lifting eyebolt
    add_cylinder(bm, Vector((0, 0, z_top_cowl + 0.038 * s)), 0.024 * s, 0.024 * s, 0.048 * s, segs=16, mat_idx=4)

    motor_mat = mats["motor_shear"] if is_high_shear else mats["motor_std"]
    obj = finalize_bmesh_to_object(
        bm,
        name,
        [motor_mat, mats["motor_dark"], mats["flange_steel"], mats["bolt_dark"], mats["internals"]],
        location_bl=three_to_bl(base_pos_three),
        parent=parent,
    )
    set_node_extras(
        obj,
        equipment_id=equipment_id,
        layer="instruments",
        subpart_label=subpart_label,
        tag_id=tag_id,
    )
    return obj


def create_side_probe(
    name: str,
    parent: bpy.types.Object,
    pos_three: tuple[float, float, float],
    direction_three: tuple[float, float, float],
    mats: dict[str, bpy.types.Material],
    equipment_id: str,
    subpart_label: str,
    tag_id: str,
    insertion_len: float = 0.24,
    external_len: float = 0.20,
) -> bpy.types.Object:
    bm = bmesh.new()
    n_ext = three_to_bl(direction_three).normalized()
    q = quat_align_z(n_ext)

    add_bolted_flange(
        bm,
        Vector((0, 0, 0)),
        n_ext,
        pipe_r=0.036,
        flange_r=0.074,
        thickness=0.020,
        bolt_count=6,
        bolt_r=0.006,
        mat_flange=1,
        mat_bolt=2,
        segs=24,
    )
    add_cylinder(bm, -n_ext * (insertion_len * 0.5), 0.016, 0.018, insertion_len, segs=18, mat_idx=0, axis_quat=q)
    add_cylinder(bm, -n_ext * (insertion_len + 0.012), 0.009, 0.016, 0.024, segs=18, mat_idx=0, axis_quat=q)
    add_cylinder(bm, n_ext * 0.035, 0.028, 0.028, 0.05, segs=6, mat_idx=1, axis_quat=q)
    add_cylinder(bm, n_ext * 0.09, 0.020, 0.020, 0.07, segs=16, mat_idx=0, axis_quat=q)
    add_chamfered_disc(bm, n_ext * (0.12 + external_len * 0.35), 0.054, 0.096, chamfer=0.006, segs=24, mat_idx=3, axis_quat=q)
    add_chamfered_disc(bm, n_ext * (0.12 + external_len * 0.65), 0.044, 0.026, chamfer=0.004, segs=24, mat_idx=2, axis_quat=q)

    obj = finalize_bmesh_to_object(
        bm,
        name,
        [mats["internals"], mats["flange_steel"], mats["bolt_dark"], mats["probe_red"]],
        location_bl=three_to_bl(pos_three),
        parent=parent,
    )
    set_node_extras(
        obj,
        equipment_id=equipment_id,
        layer="instruments",
        subpart_label=subpart_label,
        tag_id=tag_id,
    )
    return obj


def create_liquid_cylinder(
    name: str,
    parent: bpy.types.Object,
    center_three: tuple[float, float, float],
    radius: float,
    height: float,
    mat: bpy.types.Material,
    equipment_id: str,
    subpart_label: str,
) -> bpy.types.Object:
    bm = bmesh.new()
    add_cylinder(bm, Vector((0, 0, 0)), radius, radius, height, segs=48, mat_idx=0)
    obj = finalize_bmesh_to_object(
        bm,
        name,
        [mat],
        location_bl=three_to_bl(center_three),
        parent=parent,
    )
    set_node_extras(obj, equipment_id=equipment_id, layer="liquid", subpart_label=subpart_label)
    return obj


# =============================================================================
# 5. Dark Graphite Skid Plinth, Grating Deck, Spill Bund, Mezzanine & Caged Ladder
# =============================================================================

def build_skid_and_platform(
    mats: dict[str, bpy.types.Material],
    ports_data: dict[str, Any],
) -> bpy.types.Object:
    root = create_empty("SKID_PLATFORM_ROOT", Vector((0, 0, 0)), display_size=0.35)
    set_node_extras(
        root,
        equipment_id=None,
        set_null_layer=True,
        subpart_label="装置撬块与夹层平台总成",
        non_pickable=True,
    )

    # 1. SKID_BASE_PLINTH: Dark graphite structural steel frame + metallic ribbed anti-slip grating deck (top Y=0.14)
    bm = bmesh.new()
    # Main dark metallic deck plate (top at Y = 0.136 so anti-slip tread ribs finish flush at Y = 0.14)
    add_box(bm, three_to_bl((0.2, 0.114, -0.5)), (22.92, 5.12, 0.044), mat_idx=0)
    # Recessed drainage grating walkway strips along front & rear aisles
    for z_strip in (-2.55, 1.55):
        for x_slat in range(-110, 115, 3):
            add_box(bm, three_to_bl((x_slat * 0.1, 0.138, z_strip)), (0.045, 0.72, 0.004), mat_idx=2)
    # Perimeter C-channel industrial skid skirt beams (Y = 0.0..0.14)
    add_box(bm, three_to_bl((0.2, 0.07, -3.07)), (23.0, 0.06, 0.14), mat_idx=1)
    add_box(bm, three_to_bl((0.2, 0.07, 2.07)), (23.0, 0.06, 0.14), mat_idx=1)
    add_box(bm, three_to_bl((-11.27, 0.07, -0.5)), (0.06, 5.20, 0.14), mat_idx=1)
    add_box(bm, three_to_bl((11.67, 0.07, -0.5)), (0.06, 5.20, 0.14), mat_idx=1)
    # Internal structural steel I-beam sub-frame underneath
    for z_beam in (-1.75, -0.50, 0.75):
        add_box(bm, three_to_bl((0.2, 0.045, z_beam)), (22.88, 0.12, 0.09), mat_idx=1)
    for x_rib in range(-11, 13, 2):
        add_box(bm, three_to_bl((float(x_rib), 0.045, -0.5)), (0.10, 5.04, 0.088), mat_idx=1)
    # Corner lifting padeyes
    for lx in (-11.18, 11.58):
        for lz in (-3.00, 2.00):
            add_box(bm, three_to_bl((lx, 0.07, lz)), (0.18, 0.18, 0.14), mat_idx=2)
    plinth = finalize_bmesh_to_object(
        bm, "SKID_BASE_PLINTH", [mats["skid_deck"], mats["skid_frame"], mats["flange_steel"]], parent=root
    )
    set_node_extras(plinth, set_null_layer=True, subpart_label="深石墨工业钢构撬装底座", non_pickable=True)

    # 2. SKID_SPILL_BUND: Sleek dark-graphite containment curb + narrow amber-gold safety bevel cap trim
    bm = bmesh.new()
    bund_h = 0.075
    bund_y = 0.14 + bund_h * 0.5
    bund_t = 0.065
    add_box(bm, three_to_bl((0.2, bund_y, -3.065)), (23.0, bund_t, bund_h), mat_idx=0)
    add_box(bm, three_to_bl((0.2, bund_y, 2.065)), (23.0, bund_t, bund_h), mat_idx=0)
    add_box(bm, three_to_bl((-11.265, bund_y, -0.5)), (bund_t, 5.2, bund_h), mat_idx=0)
    add_box(bm, three_to_bl((11.665, bund_y, -0.5)), (bund_t, 5.2, bund_h), mat_idx=0)
    # Sleek narrow safety edge strip (only 24mm wide, subtle dark-mode accent)
    trim_y = 0.14 + bund_h + 0.006
    add_box(bm, three_to_bl((0.2, trim_y, -3.065)), (23.0, 0.024, 0.012), mat_idx=1)
    add_box(bm, three_to_bl((0.2, trim_y, 2.065)), (23.0, 0.024, 0.012), mat_idx=1)
    add_box(bm, three_to_bl((-11.265, trim_y, -0.5)), (0.024, 5.2, 0.012), mat_idx=1)
    add_box(bm, three_to_bl((11.665, trim_y, -0.5)), (0.024, 5.2, 0.012), mat_idx=1)
    bund = finalize_bmesh_to_object(
        bm, "SKID_SPILL_BUND", [mats["skid_frame"], mats["safety_yellow"]], parent=root
    )
    set_node_extras(bund, set_null_layer=True, subpart_label="撬块防溢围堰与窄边警示包边", non_pickable=True)

    # 3. MEZZANINE_VACUUM_DECK: Dark-graphite H-beam platform (top Y=3.31)
    bm = bmesh.new()
    add_box(bm, three_to_bl((-3.1, 3.29, -2.1)), (4.80, 2.20, 0.04), mat_idx=0)
    # Grating accent ribs on mezzanine deck
    for x_s in range(-54, -7, 2):
        add_box(bm, three_to_bl((x_s * 0.1, 3.311, -2.1)), (0.035, 2.06, 0.004), mat_idx=3)
    add_box(bm, three_to_bl((-3.1, 3.21, -3.15)), (4.80, 0.11, 0.14), mat_idx=1)
    add_box(bm, three_to_bl((-3.1, 3.21, -1.05)), (4.80, 0.11, 0.14), mat_idx=1)
    for xb in (-5.45, -3.90, -2.30, -0.75):
        add_box(bm, three_to_bl((xb, 3.21, -2.1)), (0.11, 2.10, 0.14), mat_idx=1)
    col_coords = [(-5.40, -3.10), (-0.80, -3.10), (-5.40, -1.10), (-0.80, -1.10)]
    col_h = 3.18 - 0.14
    for cx, cz in col_coords:
        add_box(bm, three_to_bl((cx, 0.14 + col_h * 0.5, cz)), (0.13, 0.024, col_h), mat_idx=1)
        add_box(bm, three_to_bl((cx - 0.058, 0.14 + col_h * 0.5, cz)), (0.022, 0.13, col_h), mat_idx=1)
        add_box(bm, three_to_bl((cx + 0.058, 0.14 + col_h * 0.5, cz)), (0.022, 0.13, col_h), mat_idx=1)
        add_box(bm, three_to_bl((cx, 0.155, cz)), (0.30, 0.30, 0.032), mat_idx=3)
        for sx in (-0.10, 0.10):
            for sz in (-0.10, 0.10):
                add_cylinder(bm, three_to_bl((cx + sx, 0.182, cz + sz)), 0.011, 0.011, 0.025, segs=6, mat_idx=2)
        dx_sign = 1.0 if cx < -3.0 else -1.0
        p0 = three_to_bl((cx, 2.62, cz))
        p1 = three_to_bl((cx + dx_sign * 0.58, 3.17, cz))
        d = p1 - p0
        q = quat_align_z(d)
        add_cylinder(bm, 0.5 * (p0 + p1), 0.032, 0.032, d.length, segs=12, mat_idx=1, axis_quat=q)
    deck = finalize_bmesh_to_object(
        bm,
        "MEZZANINE_VACUUM_DECK",
        [mats["skid_deck"], mats["skid_frame"], mats["bolt_dark"], mats["flange_steel"]],
        parent=root,
    )
    set_node_extras(deck, set_null_layer=True, subpart_label="真空夹层钢结构平台", non_pickable=True)

    # 4. MEZZANINE_GUARDRAILS: Industrial double-rail fall-protection guardrails + kickplate toe-board
    bm = bmesh.new()
    y0 = 3.31
    rail_r = 0.022
    rail_segments = [
        ((-5.46, -3.16), (-0.74, -3.16)),
        ((-5.46, -1.04), (-0.74, -1.04)),
        ((-5.46, -3.16), (-5.46, -1.04)),
        ((-0.74, -3.16), (-0.74, -2.42)),
        ((-0.74, -1.78), (-0.74, -1.04)),
    ]
    for (x0, z0), (x1, z1) in rail_segments:
        seg_len = (Vector((x1, z1)) - Vector((x0, z0))).length
        # Top rail (amber-gold safety accent) & Mid rail (titanium-gray steel)
        for dy, m_idx in ((1.06, 0), (0.56, 1)):
            a = three_to_bl((x0, y0 + dy, z0))
            b = three_to_bl((x1, y0 + dy, z1))
            d = b - a
            q = quat_align_z(d)
            add_cylinder(bm, 0.5 * (a + b), rail_r, rail_r, d.length, segs=16, mat_idx=m_idx, axis_quat=q)
        # Toe-board kickplate (+0.075m, height 0.13m)
        mid_x, mid_z = 0.5 * (x0 + x1), 0.5 * (z0 + z1)
        if abs(x1 - x0) > abs(z1 - z0):
            add_box(bm, three_to_bl((mid_x, y0 + 0.075, mid_z)), (seg_len, 0.018, 0.13), mat_idx=1)
        else:
            add_box(bm, three_to_bl((mid_x, y0 + 0.075, mid_z)), (0.018, seg_len, 0.13), mat_idx=1)
        # Vertical stanchions with bolted base plates
        n_posts = max(2, int(round(seg_len / 1.15)) + 1)
        for k in range(n_posts):
            t = k / (n_posts - 1)
            px = x0 + (x1 - x0) * t
            pz = z0 + (z1 - z0) * t
            add_cylinder(bm, three_to_bl((px, y0 + 0.53, pz)), 0.022, 0.022, 1.06, segs=14, mat_idx=1)
            add_box(bm, three_to_bl((px, y0 + 0.012, pz)), (0.09, 0.09, 0.024), mat_idx=2)

    guardrails = finalize_bmesh_to_object(
        bm, "MEZZANINE_GUARDRAILS", [mats["safety_yellow"], mats["flange_steel"], mats["skid_frame"]], parent=root
    )
    set_node_extras(guardrails, set_null_layer=True, subpart_label="夹层平台双道安全护栏与踢脚板", non_pickable=True)

    # 5. MEZZANINE_LADDER: Full industrial caged vertical access ladder (5 safety hoops + 3 cage vertical flat-bars)
    bm = bmesh.new()
    lad_x = -0.62
    lad_z_c = -2.10
    half_w = 0.22
    lad_y_bot = 0.14
    lad_y_top = 4.37
    lad_h = lad_y_top - lad_y_bot
    for sz in (-half_w, half_w):
        add_box(bm, three_to_bl((lad_x, lad_y_bot + lad_h * 0.5, lad_z_c + sz)), (0.056, 0.020, lad_h), mat_idx=1)
        for by in (0.65, 1.85, 3.18):
            add_box(bm, three_to_bl((lad_x - 0.07, by, lad_z_c + sz)), (0.14, 0.032, 0.042), mat_idx=2)
    q_z = quat_align_z(Vector((0, 1, 0)))
    for k in range(11):
        ry = 0.36 + k * 0.295
        add_cylinder(bm, three_to_bl((lad_x, ry, lad_z_c)), 0.014, 0.014, half_w * 2.0, segs=12, mat_idx=0, axis_quat=q_z)
    # 5 safety cage hoops from Y=2.15 to Y=4.15 + 3 vertical flat cage bars
    cage_r = 0.36
    for hy in (2.15, 2.65, 3.15, 3.65, 4.15):
        add_arc_shell(
            bm,
            r_inner=cage_r - 0.018,
            r_outer=cage_r,
            z_bot=hy - 0.018,
            z_top=hy + 0.018,
            deg_start=-90.0,
            deg_end=90.0,
            segs=24,
            mat_idx=1,
            center_xy=(lad_x + 0.02, -lad_z_c),
            chamfer=0.002,
        )
    for deg in (-55.0, 0.0, 55.0):
        ang = math.radians(deg)
        vx = lad_x + 0.02 + (cage_r - 0.009) * math.cos(ang)
        vy = -lad_z_c + (cage_r - 0.009) * math.sin(ang)
        add_box(bm, Vector((vx, vy, 3.15)), (0.014, 0.032, 2.02), mat_idx=0, rot_euler=Euler((0, 0, ang)))

    ladder = finalize_bmesh_to_object(
        bm, "MEZZANINE_LADDER", [mats["safety_yellow"], mats["flange_steel"], mats["skid_frame"]], parent=root
    )
    set_node_extras(ladder, set_null_layer=True, subpart_label="真空平台带护笼直爬梯", non_pickable=True)

    # 6. OVERHEAD_PIPE_RACKS: Bolted steel base anchor pads at ports.json rackSupports footprints
    bm = bmesh.new()
    seen_pads: set[tuple[float, float]] = set()
    for route in ports_data.get("routes", []):
        for sup in route.get("rackSupports", []):
            rx, rz = float(sup["x"]), float(sup["z"])
            key = (round(rx, 2), round(rz, 2))
            if key in seen_pads:
                continue
            seen_pads.add(key)
            add_box(bm, three_to_bl((rx, 0.155, rz)), (0.26, 0.26, 0.032), mat_idx=0)
            for sx in (-0.09, 0.09):
                for sz in (-0.09, 0.09):
                    add_cylinder(bm, three_to_bl((rx + sx, 0.182, rz + sz)), 0.010, 0.010, 0.024, segs=6, mat_idx=1)
    racks = finalize_bmesh_to_object(
        bm, "OVERHEAD_PIPE_RACKS", [mats["flange_steel"], mats["bolt_dark"]], parent=root
    )
    set_node_extras(racks, set_null_layer=True, subpart_label="高空管架底座锚板", non_pickable=True)
    return root


# =============================================================================
# 6. Build All 8 Process Equipment Units (Showroom Industrial Precision)
# =============================================================================

def attach_unit_ports(
    unit_root: bpy.types.Object,
    unit_origin_three: list[float],
    unit_ports: list[dict[str, Any]],
) -> None:
    ux, uy, uz = unit_origin_three
    for p in unit_ports:
        port_id = p["portId"]
        px, py, pz = p["xyz"]
        local_three = (px - ux, py - uy, pz - uz)
        quat = port_normal_to_bl_quat(p["normal"])
        empty = create_empty(
            f"PORT_{port_id}",
            location_bl=three_to_bl(local_three),
            rotation_quat=quat,
            parent=unit_root,
            display_size=0.14,
        )
        set_node_extras(
            empty,
            equipment_id=p["equipmentId"],
            layer=None,
            set_null_layer=True,
            port_id=port_id,
            subpart_label=p.get("description", port_id),
            non_pickable=True,
        )


def build_unit_v101(
    unit_cfg: dict[str, Any],
    unit_ports: list[dict[str, Any]],
    mats: dict[str, bpy.types.Material],
) -> bpy.types.Object:
    eq_id = unit_cfg["equipmentId"]
    origin = unit_cfg["originThree"]
    root = create_empty(unit_cfg["rootNode"], three_to_bl(origin))
    set_node_extras(root, equipment_id=eq_id, set_null_layer=True, subpart_label="原料油罐 V-101")

    r_out, r_in = 0.75, 0.72
    z_bot, z_top = 0.70, 2.60

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -30.0, 210.0, segs=48, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.026, 0.705, 0.76, -30.0, 210.0, segs=48, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.026, 2.54, 2.595, -30.0, 210.0, segs=48, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "SHELL_BACK_V101", [mats["ss_shell"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-101 后240°固定筒体")

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -150.0, -30.0, segs=28, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.026, 0.705, 0.76, -150.0, -30.0, segs=28, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.026, 2.54, 2.595, -150.0, -30.0, segs=28, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "SHELL_CUT120_V101", [mats["ss_shell"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-101 前120°可拆半壳")

    # HEAD_TOP_V101: elliptical head + quick-opening bolted manway with handle + breather vent + twin lifting lugs
    bm = bmesh.new()
    add_elliptical_head(bm, r_out, 0.03, 0.05, 0.28, z_top, is_bottom=False, segs=56, rings=14, mat_idx=0)
    add_manway_cover_assembly(
        bm, three_to_bl((0.0, 3.01, 0.0)), Vector((0, 0, 1)), radius=0.16, mat_neck=0, mat_flange=1, mat_bolt=2, bolt_count=12
    )
    add_nozzle_with_flange(
        bm, three_to_bl((-0.40, 2.81, 0.0)), three_to_bl((-0.40, 3.00, 0.0)), 0.085, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=6
    )
    add_lifting_lugs(bm, r_pos=0.58, z_base=2.76, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "HEAD_TOP_V101", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-101 椭圆顶封头与人孔吊耳")

    bm = bmesh.new()
    add_conical_bottom(bm, r_out, 0.095, z_bot, 0.34, segs=56, mat_idx=0)
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 0.37, 0.0)), three_to_bl((0.0, 0.28, 0.0)), 0.13, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(bm, "CONE_BOTTOM_V101", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-101 锥底与出料法兰")

    add_support_legs_mesh("LEGS_V101", root, 0.79, 0.052, 0.98, mats, eq_id, "V-101 落地支腿与加强筋")
    create_liquid_cylinder("LIQ_V101_RAW_OIL", root, (0.0, 1.595, 0.0), 0.68, 1.75, mats["liq_gold"], eq_id, "V-101 原料油液柱")

    bm = bmesh.new()
    for sy in (0.95, 2.35):
        add_nozzle_with_flange(
            bm, three_to_bl((0.0, sy, 0.72)), three_to_bl((0.0, sy, 0.84)), 0.055, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=4
        )
    add_cylinder(bm, three_to_bl((0.0, 1.65, 0.86)), 0.032, 0.032, 1.48, segs=20, mat_idx=3)
    add_box(bm, three_to_bl((0.0, 1.65, 0.83)), (0.095, 0.03, 1.46), mat_idx=1)
    obj = finalize_bmesh_to_object(
        bm, "SIGHT_V101_LI01", [mats["ss_shell"], mats["flange_steel"], mats["bolt_dark"], mats["glass"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="instruments", subpart_label="V-101 液位视镜 LI-01", tag_id="LI-01")

    np = create_empty("NAMEPLATE_V101", three_to_bl((0.0, 2.35, 0.77)), parent=root, display_size=0.10)
    set_node_extras(np, equipment_id=eq_id, layer="instruments", subpart_label="V-101 设备铭牌锚点")

    attach_unit_ports(root, origin, unit_ports)
    return root


def build_unit_v102(
    unit_cfg: dict[str, Any],
    unit_ports: list[dict[str, Any]],
    mats: dict[str, bpy.types.Material],
) -> bpy.types.Object:
    eq_id = unit_cfg["equipmentId"]
    origin = unit_cfg["originThree"]
    root = create_empty(unit_cfg["rootNode"], three_to_bl(origin))
    set_node_extras(root, equipment_id=eq_id, set_null_layer=True, subpart_label="甘油-酶预混罐 V-102")

    r_out, r_in = 0.66, 0.635
    z_bot, z_top = 0.73, 2.38

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -30.0, 210.0, segs=48, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.022, 0.735, 0.785, -30.0, 210.0, segs=48, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.022, 2.325, 2.375, -30.0, 210.0, segs=48, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "SHELL_BACK_V102", [mats["ss_shell"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-102 后240°固定筒体")

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -150.0, -30.0, segs=28, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.022, 0.735, 0.785, -150.0, -30.0, segs=28, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.022, 2.325, 2.375, -150.0, -30.0, segs=28, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "SHELL_CUT120_V102", [mats["ss_shell"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-102 前120°可拆半壳")

    bm = bmesh.new()
    add_elliptical_head(bm, r_out, 0.025, 0.04, 0.24, z_top, is_bottom=False, segs=56, rings=14, mat_idx=0)
    add_manway_cover_assembly(
        bm, three_to_bl((0.36, 2.66, 0.14)), Vector((0, 0, 1)), radius=0.11, mat_neck=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    add_lifting_lugs(bm, r_pos=0.52, z_base=2.50, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "HEAD_TOP_V102", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-102 椭圆顶封头与加料人孔")

    bm = bmesh.new()
    add_conical_bottom(bm, r_out, 0.085, z_bot, 0.40, segs=56, mat_idx=0)
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 0.42, 0.0)), three_to_bl((0.0, 0.34, 0.0)), 0.12, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(bm, "CONE_BOTTOM_V102", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-102 锥底与出料法兰")

    add_support_legs_mesh("LEGS_V102", root, 0.70, 0.048, 0.96, mats, eq_id, "V-102 落地支腿与加强筋")
    create_liquid_cylinder("LIQ_V102_PREMIX", root, (0.0, 1.50, 0.0), 0.59, 1.50, mats["liq_emulsion"], eq_id, "V-102 甘油-酶预混液")

    bm = bmesh.new()
    add_cylinder(bm, Vector((0, 0, 0.20)), 0.028, 0.028, 1.84, segs=20, mat_idx=0)
    add_chamfered_disc(bm, Vector((0, 0, -0.52)), 0.064, 0.10, chamfer=0.005, segs=24, mat_idx=1)
    for k in range(4):
        ang = math.radians(k * 90)
        bx, by = 0.22 * math.cos(ang), 0.22 * math.sin(ang)
        add_box(bm, Vector((bx, by, -0.52)), (0.36, 0.018, 0.11), mat_idx=0, rot_euler=Euler((math.radians(38), 0.0, ang)))
    add_chamfered_disc(bm, Vector((0, 0, 0.05)), 0.056, 0.08, chamfer=0.004, segs=20, mat_idx=1)
    for k in range(2):
        ang = math.radians(45 + k * 180)
        bx, by = 0.18 * math.cos(ang), 0.18 * math.sin(ang)
        add_box(bm, Vector((bx, by, 0.05)), (0.28, 0.016, 0.09), mat_idx=0, rot_euler=Euler((math.radians(35), 0.0, ang)))
    shaft = finalize_bmesh_to_object(
        bm, "MOV_V102_AGITATOR_SHAFT", [mats["internals"], mats["flange_steel"]], location_bl=three_to_bl((0.0, 1.55, 0.0)), parent=root
    )
    set_node_extras(shaft, equipment_id=eq_id, layer="internals", movable_axis="Y", subpart_label="V-102 预混搅拌轴与斜叶桨")

    create_industrial_motor(
        "MOTOR_V102_TOP", root, (0.0, 2.66, 0.0), scale=0.88, mats=mats,
        equipment_id=eq_id, subpart_label="V-102 顶置防爆减速搅拌电机", is_high_shear=False, has_gearbox=True
    )

    sl = create_empty("STATUS_LAMP_V102", three_to_bl((0.30, 2.85, 0.40)), parent=root, display_size=0.08)
    set_node_extras(sl, equipment_id=eq_id, layer="instruments", subpart_label="V-102 电机运行状态灯锚点")
    np = create_empty("NAMEPLATE_V102", three_to_bl((0.0, 2.15, 0.68)), parent=root, display_size=0.10)
    set_node_extras(np, equipment_id=eq_id, layer="instruments", subpart_label="V-102 设备铭牌锚点")

    attach_unit_ports(root, origin, unit_ports)
    return root


def build_unit_vc101(
    unit_cfg: dict[str, Any],
    unit_ports: list[dict[str, Any]],
    mats: dict[str, bpy.types.Material],
) -> bpy.types.Object:
    eq_id = unit_cfg["equipmentId"]
    origin = unit_cfg["originThree"]
    root = create_empty(unit_cfg["rootNode"], three_to_bl(origin))
    set_node_extras(root, equipment_id=eq_id, set_null_layer=True, subpart_label="冷凝捕集与真空系统 VC-101")

    cx = -1.10
    r_out, r_in = 0.45, 0.425
    z_bot, z_top = 0.28, 1.48

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -30.0, 210.0, segs=48, mat_idx=0, center_xy=(cx, 0.0))
    add_elliptical_head(bm, r_out, 0.025, 0.03, 0.14, z_bot, is_bottom=True, segs=48, rings=10, mat_idx=0, center_xy=(cx, 0.0))
    for k in range(4):
        ang = math.radians(45 + 90 * k)
        lx, ly = cx + 0.38 * math.cos(ang), 0.38 * math.sin(ang)
        add_cylinder(bm, Vector((lx, ly, 0.18)), 0.035, 0.035, 0.36, segs=16, mat_idx=1)
        add_box(bm, Vector((lx, ly, 0.012)), (0.13, 0.13, 0.024), mat_idx=1)
    add_nozzle_with_flange(
        bm, three_to_bl((cx + 0.40, 1.14, 0.0)), three_to_bl((-0.65, 1.14, 0.0)), 0.112, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(
        bm, "SHELL_BACK_VC101_COND", [mats["ss_shell"], mats["flange_steel"], mats["bolt_dark"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="VC-101 冷凝罐后240°固定壳")

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -150.0, -30.0, segs=24, mat_idx=0, center_xy=(cx, 0.0))
    obj = finalize_bmesh_to_object(bm, "SHELL_CUT120_VC101_COND", [mats["ss_shell"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="VC-101 冷凝罐前120°可拆半壳")

    bm = bmesh.new()
    add_bolted_flange(
        bm,
        three_to_bl((cx, z_top + 0.026, 0.0)),
        Vector((0, 0, 1)),
        pipe_r=r_out * 0.92,
        flange_r=r_out + 0.068,
        thickness=0.026,
        bolt_count=16,
        bolt_r=0.009,
        mat_flange=1,
        mat_bolt=2,
        mat_gasket=3,
        paired=True,
        segs=48,
    )
    add_elliptical_head(bm, r_out, 0.025, 0.02, 0.11, z_top + 0.052, is_bottom=False, segs=48, rings=10, mat_idx=0, center_xy=(cx, 0.0))
    add_nozzle_with_flange(
        bm, three_to_bl((cx, 1.56, 0.0)), three_to_bl((cx, 1.64, 0.0)), 0.124, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    add_lifting_lugs(bm, r_pos=0.33, z_base=1.55, mat_idx=1, center_xy=(cx, 0.0))
    obj = finalize_bmesh_to_object(
        bm, "CAP_VC101_COND", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"], mats["gasket"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="VC-101 冷凝罐密集螺栓顶盖")

    bm = bmesh.new()
    add_helical_coil(bm, (cx, 0.0), r_helix=0.29, tube_r=0.022, z_start=0.45, z_end=1.35, turns=7.0, segs_per_turn=24, tube_segs=10, mat_idx=0)
    obj = finalize_bmesh_to_object(bm, "COIL_VC101_CONDENSER", [mats["coil_copper"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="internals", subpart_label="VC-101 内部紫铜螺旋冷凝盘管", tag_id="TI-02")

    create_liquid_cylinder(
        "LIQ_VC101_CONDENSATE", root, (cx, 0.875, 0.0), 0.37, 1.15, mats["liq_condensate"], eq_id, "VC-101 冷凝水液柱"
    )

    bm = bmesh.new()
    add_box(bm, three_to_bl((1.10, 0.03, 0.0)), (1.50, 0.96, 0.06), mat_idx=1)
    add_box(bm, three_to_bl((1.10, 0.48, 0.0)), (1.42, 0.88, 0.84), mat_idx=0)
    add_box(bm, three_to_bl((0.76, 0.48, 0.445)), (0.58, 0.022, 0.72), mat_idx=1)
    add_box(bm, three_to_bl((1.44, 0.48, 0.445)), (0.58, 0.022, 0.72), mat_idx=1)
    for k in range(6):
        add_box(bm, three_to_bl((1.44, 0.22 + k * 0.052, 0.46)), (0.44, 0.016, 0.016), mat_idx=2)
    obj = finalize_bmesh_to_object(
        bm, "CABINET_VC101_PUMP", [mats["cabinet_body"], mats["flange_steel"], mats["bolt_dark"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="VC-101 真空泵组机柜")

    bm = bmesh.new()
    q_x = quat_align_z(Vector((1, 0, 0)))
    add_box(bm, three_to_bl((0.92, 0.94, 0.0)), (0.34, 0.42, 0.08), mat_idx=1)
    add_box(bm, three_to_bl((1.45, 0.94, 0.0)), (0.34, 0.42, 0.08), mat_idx=1)
    add_chamfered_disc(bm, three_to_bl((0.90, 1.14, 0.0)), 0.195, 0.36, chamfer=0.010, segs=32, mat_idx=1, axis_quat=q_x)
    add_nozzle_with_flange(
        bm, three_to_bl((0.76, 1.14, 0.0)), three_to_bl((0.65, 1.14, 0.0)), 0.112, mat_pipe=1, mat_flange=1, mat_bolt=2, bolt_count=6
    )
    # Bright silver coupling guard
    add_chamfered_disc(bm, three_to_bl((1.14, 1.14, 0.0)), 0.102, 0.14, chamfer=0.005, segs=24, mat_idx=3, axis_quat=q_x)
    # Finned horizontal obsidian-blue motor + junction box
    add_cylinder(bm, three_to_bl((1.44, 1.14, 0.0)), 0.175, 0.175, 0.46, segs=32, mat_idx=0, axis_quat=q_x)
    for k in range(18):
        ang = 2.0 * math.pi * k / 18
        fy = 1.14 + 0.188 * math.cos(ang)
        fz = 0.188 * math.sin(ang)
        add_box(bm, three_to_bl((1.44, fy, fz)), (0.40, 0.010, 0.026), mat_idx=0, rot_euler=Euler((ang, 0.0, 0.0)))
    add_box(bm, three_to_bl((1.44, 1.34, 0.0)), (0.13, 0.12, 0.09), mat_idx=2)
    add_cylinder(bm, three_to_bl((0.90, 1.44, 0.0)), 0.056, 0.056, 0.24, segs=20, mat_idx=2)
    obj = finalize_bmesh_to_object(
        bm, "MOTOR_VC101_PUMP", [mats["motor_shear"], mats["flange_steel"], mats["bolt_dark"], mats["internals"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="VC-101 真空泵与防爆驱动电机", tag_id="PIC-01")

    for name, pos, lbl, tag in [
        ("METER_VC101_PIC01", (0.55, 0.72, 0.48), "VC-101 真空度微屏锚点", "PIC-01"),
        ("STATUS_LAMP_VC101", (1.44, 1.48, 0.18), "VC-101 真空泵状态灯锚点", "PIC-01"),
        ("NAMEPLATE_VC101", (-1.10, 1.25, 0.48), "VC-101 设备铭牌锚点", None),
    ]:
        e = create_empty(name, three_to_bl(pos), parent=root, display_size=0.09)
        set_node_extras(e, equipment_id=eq_id, layer="instruments", subpart_label=lbl, tag_id=tag)

    attach_unit_ports(root, origin, unit_ports)
    return root


def build_unit_r201(
    unit_cfg: dict[str, Any],
    unit_ports: list[dict[str, Any]],
    mats: dict[str, bpy.types.Material],
) -> tuple[bpy.types.Object, dict[str, Any]]:
    eq_id = unit_cfg["equipmentId"]
    origin = unit_cfg["originThree"]
    root = create_empty(unit_cfg["rootNode"], three_to_bl(origin))
    set_node_extras(root, equipment_id=eq_id, set_null_layer=True, subpart_label="100 L 三电机反应釜 R-201")

    r_in = 1.06
    r_out = 1.10
    z_cyl_bot = 0.80
    z_cyl_top = 2.96

    r_jac_in = 1.24
    r_jac_out = 1.28
    z_jac_bot = 0.88
    z_jac_top = 2.54

    # ------------------------------------------------------------------
    # Layer 1: Outer Heating Jacket (64-seg high-res + polished copper-gold coils)
    # ------------------------------------------------------------------
    bm = bmesh.new()
    add_arc_shell(bm, r_jac_in, r_jac_out, z_jac_bot, z_jac_top, -30.0, 210.0, segs=56, mat_idx=0, chamfer=0.005)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_top - 0.036, z_jac_top - 0.001, -30.0, 210.0, segs=56, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_bot + 0.001, z_jac_bot + 0.036, -30.0, 210.0, segs=56, mat_idx=1)
    # Reinforcing girth ribs on outer jacket
    add_arc_shell(bm, r_jac_out + 0.001, r_jac_out + 0.022, 1.38, 1.43, -30.0, 210.0, segs=56, mat_idx=1)
    add_arc_shell(bm, r_jac_out + 0.001, r_jac_out + 0.022, 2.02, 2.07, -30.0, 210.0, segs=56, mat_idx=1)
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 2.38, -1.24)), three_to_bl((0.0, 2.38, -1.42)), 0.09, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=6
    )
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 1.06, -1.24)), three_to_bl((0.0, 1.06, -1.42)), 0.09, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=6
    )
    obj = finalize_bmesh_to_object(
        bm, "JACKET_BACK_R201", [mats["ss_jacket"], mats["flange_steel"], mats["bolt_dark"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="jacket", subpart_label="R-201 后240°外加热夹套", tag_id="TIC-01")

    bm = bmesh.new()
    add_arc_shell(bm, r_jac_in, r_jac_out, z_jac_bot, z_jac_top, -150.0, -30.0, segs=32, mat_idx=0, chamfer=0.005)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_top - 0.036, z_jac_top - 0.001, -150.0, -30.0, segs=32, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_bot + 0.001, z_jac_bot + 0.036, -150.0, -30.0, segs=32, mat_idx=1)
    add_arc_shell(bm, r_jac_out + 0.001, r_jac_out + 0.022, 1.38, 1.43, -150.0, -30.0, segs=32, mat_idx=1)
    add_arc_shell(bm, r_jac_out + 0.001, r_jac_out + 0.022, 2.02, 2.07, -150.0, -30.0, segs=32, mat_idx=1)
    # Front 120 deg gleaming polished copper-gold inner heating coil
    add_arc_coil_tiers(
        bm, (0.0, 0.0), r_helix=1.168, tube_r=0.029, z_start=0.98, z_end=2.36, turns=9,
        deg_start=-147.0, deg_end=-33.0, segs_per_arc=20, tube_segs=12, mat_idx=2, add_manifolds=True
    )
    obj = finalize_bmesh_to_object(
        bm, "JACKET_CUT120_R201", [mats["ss_jacket"], mats["flange_steel"], mats["coil_copper"]], parent=root
    )
    set_node_extras(
        obj,
        equipment_id=eq_id,
        layer="jacket",
        explode_offset=[0.0, 0.0, 1.15],
        subpart_label="R-201 前120°可拆外夹套（含紫铜螺旋盘管）",
        tag_id="TIC-01",
    )

    bm = bmesh.new()
    add_arc_coil_tiers(
        bm, (0.0, 0.0), r_helix=1.168, tube_r=0.029, z_start=0.98, z_end=2.36, turns=9,
        deg_start=-29.0, deg_end=209.0, segs_per_arc=34, tube_segs=12, mat_idx=0, add_manifolds=True
    )
    obj = finalize_bmesh_to_object(bm, "JACKET_COIL_R201", [mats["coil_copper"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="jacket", subpart_label="R-201 夹套内紫铜螺旋伴热盘管", tag_id="TIC-01")

    # ------------------------------------------------------------------
    # Layer 2: Inner Vessel Shell (64-seg precision 316L + conical bottom discharge reducer)
    # ------------------------------------------------------------------
    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_cyl_bot, z_cyl_top, -30.0, 210.0, segs=56, mat_idx=0, chamfer=0.005)
    add_nozzle_with_flange(
        bm, three_to_bl((-1.04, 2.91, 0.0)), three_to_bl((-1.15, 2.91, 0.0)), 0.13, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(
        bm, "SHELL_BACK_R201", [mats["ss_shell"], mats["flange_steel"], mats["bolt_dark"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="R-201 内釜后240°固定筒体")

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_cyl_bot, z_cyl_top, -150.0, -30.0, segs=32, mat_idx=0, chamfer=0.005)
    obj = finalize_bmesh_to_object(bm, "SHELL_CUT120_R201", [mats["ss_shell"]], parent=root)
    set_node_extras(
        obj,
        equipment_id=eq_id,
        layer="shell",
        explode_offset=[0.0, 0.0, 0.90],
        subpart_label="R-201 内釜前120°可拆半壳",
    )

    # HEAD_BOTTOM_R201: 64-seg elliptical bottom dish + conical transition reducer neck to PORT_P-R201-DISCH
    bm = bmesh.new()
    add_elliptical_head(bm, r_out, 0.04, 0.05, 0.25, z_cyl_bot, is_bottom=True, segs=64, rings=14, mat_idx=0)
    # Realistic tapered conical transition reducer neck at bottom apex (y = 0.54 down to 0.45)
    add_cylinder(bm, three_to_bl((0.0, 0.495, 0.0)), 0.075, 0.145, 0.09, segs=36, mat_idx=0)
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 0.48, 0.0)), three_to_bl((0.0, 0.42, 0.0)), 0.144, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(
        bm, "HEAD_BOTTOM_R201", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="R-201 椭圆底封头与锥形过渡出料口")

    add_support_legs_mesh(
        "LEGS_R201", root, 1.04, 0.074, 1.05, mats, eq_id, "R-201 重载落地支腿与双加强筋", count=4, with_brace_ring=True
    )

    # ------------------------------------------------------------------
    # Layer 3: Neutral Transform Container EXPLODE_TOP_R201 (layer = null!)
    # ------------------------------------------------------------------
    explode_top = create_empty("EXPLODE_TOP_R201", Vector((0.0, 0.0, 0.0)), parent=root, display_size=0.25)
    set_node_extras(
        explode_top,
        equipment_id=eq_id,
        layer=None,
        set_null_layer=True,
        movable_axis="Y",
        explode_offset=[0.0, 0.80, 0.0],
        subpart_label="R-201 顶盖与三电机爆炸拆解总成",
    )

    # Child 1: FLANGE_TOP_R201 (64-seg heavy beveled paired main flange with 32 dense bolts + spiral gasket)
    bm = bmesh.new()
    add_bolted_flange(
        bm,
        three_to_bl((0.0, z_cyl_top + 0.036, 0.0)),
        Vector((0, 0, 1)),
        pipe_r=r_in,
        flange_r=1.25,
        thickness=0.036,
        bolt_count=32,
        bolt_r=0.013,
        mat_flange=0,
        mat_bolt=1,
        mat_gasket=2,
        paired=True,
        segs=64,
    )
    obj = finalize_bmesh_to_object(
        bm, "FLANGE_TOP_R201", [mats["flange_steel"], mats["bolt_dark"], mats["gasket"]], parent=explode_top
    )
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="R-201 顶部 32 螺栓主配对法兰")

    # Child 2: HEAD_TOP_R201 (64-seg dome + quick-opening sight manway with handle + 3 motor pedestals + ports + lifting lugs)
    bm = bmesh.new()
    z_head_base = z_cyl_top + 0.076
    add_elliptical_head(bm, r_out, 0.04, 0.02, 0.21, z_head_base, is_bottom=False, segs=64, rings=14, mat_idx=0)
    # 3 beveled machined motor mounting pedestals
    add_chamfered_disc(bm, three_to_bl((0.0, 3.27, 0.0)), 0.23, 0.16, chamfer=0.008, segs=36, mat_idx=1)
    add_chamfered_disc(bm, three_to_bl((-0.64, 3.22, 0.0)), 0.17, 0.14, chamfer=0.007, segs=32, mat_idx=1)
    add_chamfered_disc(bm, three_to_bl((0.64, 3.22, 0.0)), 0.17, 0.14, chamfer=0.007, segs=32, mat_idx=1)
    # Front-left hinged quick-opening manway cover with sight-glass lens & T-handle
    add_manway_cover_assembly(
        bm,
        three_to_bl((-0.30, 3.28, 0.56)),
        three_to_bl((-0.10, 0.96, 0.24)),
        radius=0.155,
        mat_neck=0,
        mat_flange=1,
        mat_bolt=2,
        mat_glass=3,
        bolt_count=10,
    )
    # Forged top lifting lugs
    add_lifting_lugs(bm, r_pos=0.92, z_base=3.14, mat_idx=1)
    # Port nozzles: VAC, RECYCLE, PSV
    add_nozzle_with_flange(
        bm, three_to_bl((-0.70, 3.08, -0.55)), three_to_bl((-0.70, 3.16, -0.55)), 0.124, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    add_nozzle_with_flange(
        bm, three_to_bl((0.65, 3.14, -0.20)), three_to_bl((0.65, 3.31, -0.20)), 0.128, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    add_nozzle_with_flange(
        bm, three_to_bl((1.02, 3.04, 0.25)), three_to_bl((1.02, 3.42, 0.25)), 0.16, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(
        bm, "HEAD_TOP_R201", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"], mats["glass"]], parent=explode_top
    )
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="R-201 椭圆顶盖、人孔视镜与工艺接管")

    # Child 3, 4, 5: Three top-mounted obsidian blue/black explosion-proof motors (layer="instruments")
    create_industrial_motor(
        "MOTOR_R201_CENTER", explode_top, (0.0, 3.35, 0.0), scale=1.22, mats=mats,
        equipment_id=eq_id, subpart_label="R-201 中轴低速防爆减速搅拌电机",
        is_high_shear=False, has_gearbox=True, tag_id="SI-01A"
    )
    create_industrial_motor(
        "MOTOR_R201_HOMOG_L", explode_top, (-0.64, 3.29, 0.0), scale=0.95, mats=mats,
        equipment_id=eq_id, subpart_label="R-201 左侧高速剪切防爆均质电机",
        is_high_shear=True, has_gearbox=False, tag_id="SI-01"
    )
    create_industrial_motor(
        "MOTOR_R201_HOMOG_R", explode_top, (0.64, 3.29, 0.0), scale=0.95, mats=mats,
        equipment_id=eq_id, subpart_label="R-201 右侧高速剪切防爆均质电机",
        is_high_shear=True, has_gearbox=False, tag_id="SI-01"
    )

    # ------------------------------------------------------------------
    # Layer 4: Internals (Zero-collision 3-motor shafts + 4 vertical anti-vortex baffles)
    # ------------------------------------------------------------------
    homog_x = 0.64
    homog_head_r = 0.155
    homog_head_z_bot_local = -0.84
    center_turbine_r = 0.42
    anchor_r = 0.86

    # (a) MOV_R201_CENTER_AGITATOR (pivotLocal = [0, 1.9, 0])
    bm = bmesh.new()
    add_cylinder(bm, Vector((0, 0, 0.215)), 0.044, 0.044, 2.53, segs=24, mat_idx=0)
    # Upper 4-blade 45-deg pitched-blade turbine (r = 0.42)
    add_chamfered_disc(bm, Vector((0, 0, -0.10)), 0.088, 0.12, chamfer=0.006, segs=24, mat_idx=1)
    for k in range(4):
        ang = math.radians(k * 90)
        bx, by = 0.24 * math.cos(ang), 0.24 * math.sin(ang)
        add_box(bm, Vector((bx, by, -0.10)), (0.36, 0.020, 0.12), mat_idx=0, rot_euler=Euler((math.radians(42), 0.0, ang)))
    # Mid 4-blade Rushton radial turbine with center disc (r = 0.41)
    add_chamfered_disc(bm, Vector((0, 0, -0.68)), 0.245, 0.024, chamfer=0.004, segs=32, mat_idx=1)
    for k in range(4):
        ang = math.radians(45 + k * 90)
        bx, by = 0.28 * math.cos(ang), 0.28 * math.sin(ang)
        add_box(bm, Vector((bx, by, -0.68)), (0.26, 0.020, 0.14), mat_idx=0, rot_euler=Euler((0.0, 0.0, ang)))
    # Lower swept dish-contour anchor scraper arm strictly below homogenizer heads
    add_chamfered_disc(bm, Vector((0, 0, -1.03)), 0.092, 0.09, chamfer=0.005, segs=24, mat_idx=1)
    add_box(bm, Vector((0.0, 0.0, -1.03)), (anchor_r * 1.92, 0.065, 0.055), mat_idx=0)
    for sx in (-1.0, 1.0):
        add_box(bm, Vector((sx * (anchor_r - 0.03), 0.0, -0.98)), (0.055, 0.065, 0.12), mat_idx=0)
    center_ag = finalize_bmesh_to_object(
        bm, "MOV_R201_CENTER_AGITATOR", [mats["internals"], mats["flange_steel"]],
        location_bl=three_to_bl((0.0, 1.90, 0.0)), parent=root
    )
    set_node_extras(
        center_ag, equipment_id=eq_id, layer="internals", movable_axis="Y",
        subpart_label="R-201 中轴双层折叶与底部锚式搅拌桨", tag_id="SI-01A"
    )

    # (b) MOV_R201_HOMOG_L & MOV_R201_HOMOG_R
    def build_homogenizer(name: str, x_off: float, label: str) -> bpy.types.Object:
        hbm = bmesh.new()
        add_cylinder(hbm, Vector((0, 0, 0.30)), 0.028, 0.028, 2.24, segs=20, mat_idx=0)
        add_chamfered_disc(hbm, Vector((0, 0, -0.46)), 0.124, 0.042, chamfer=0.005, segs=28, mat_idx=1)
        for k in range(3):
            ang = math.radians(k * 120)
            rx, ry = 0.095 * math.cos(ang), 0.095 * math.sin(ang)
            add_cylinder(hbm, Vector((rx, ry, -0.52)), 0.011, 0.011, 0.12, segs=10, mat_idx=0)
        add_chamfered_disc(hbm, Vector((0, 0, -0.56)), homog_head_r, 0.036, chamfer=0.004, segs=32, mat_idx=2)
        add_chamfered_disc(hbm, Vector((0, 0, -0.82)), homog_head_r, 0.036, chamfer=0.004, segs=32, mat_idx=2)
        for k in range(10):
            ang = math.radians(k * 36)
            tx, ty = (homog_head_r - 0.018) * math.cos(ang), (homog_head_r - 0.018) * math.sin(ang)
            add_box(hbm, Vector((tx, ty, -0.69)), (0.034, 0.026, 0.24), mat_idx=2, rot_euler=Euler((0.0, 0.0, ang)))
        add_cylinder(hbm, Vector((0, 0, -0.69)), 0.056, 0.056, 0.22, segs=20, mat_idx=0)
        for k in range(6):
            ang = math.radians(k * 60)
            bx, by = 0.085 * math.cos(ang), 0.085 * math.sin(ang)
            add_box(hbm, Vector((bx, by, -0.69)), (0.09, 0.014, 0.19), mat_idx=0, rot_euler=Euler((0.0, 0.0, ang)))
        h_obj = finalize_bmesh_to_object(
            hbm, name, [mats["internals"], mats["flange_steel"], mats["motor_shear"]],
            location_bl=three_to_bl((x_off, 1.90, 0.0)), parent=root
        )
        set_node_extras(h_obj, equipment_id=eq_id, layer="internals", movable_axis="Y", subpart_label=label, tag_id="SI-01")
        return h_obj

    build_homogenizer("MOV_R201_HOMOG_L", -homog_x, "R-201 左侧开槽定转子高剪切均质头")
    build_homogenizer("MOV_R201_HOMOG_R", homog_x, "R-201 右侧开槽定转子高剪切均质头")

    # (c) BAFFLES_R201: 4 vertical anti-vortex wall baffles mounted strictly inside SHELL_BACK_R201 [-30°, 210°]
    bm = bmesh.new()
    for deg in (-18.0, 58.0, 122.0, 198.0):
        ang = math.radians(deg)
        ca, sa = math.cos(ang), math.sin(ang)
        r_mid = r_in - 0.056
        # Vertical stainless baffle blade + inner beveled edge stiffener
        add_box(bm, Vector((r_mid * ca, r_mid * sa, 1.85)), (0.092, 0.020, 1.68), mat_idx=0, rot_euler=Euler((0.0, 0.0, ang)))
        for bz in (1.16, 1.85, 2.54):
            add_box(bm, Vector(((r_in - 0.014) * ca, (r_in - 0.014) * sa, bz)), (0.036, 0.036, 0.052), mat_idx=1, rot_euler=Euler((0.0, 0.0, ang)))
    baffles = finalize_bmesh_to_object(bm, "BAFFLES_R201", [mats["internals"], mats["flange_steel"]], parent=root)
    set_node_extras(baffles, equipment_id=eq_id, layer="internals", subpart_label="R-201 釜内 4 块立式防涡挡板")

    # ------------------------------------------------------------------
    # Layer 5: Liquid
    # ------------------------------------------------------------------
    create_liquid_cylinder(
        "LIQ_R201_EMULSION", root, (0.0, 1.845, 0.0), 1.01, 2.05, mats["liq_emulsion"], eq_id, "R-201 釜内反应乳化液"
    )

    # ------------------------------------------------------------------
    # Layer 6: Probes & Enhanced PSV-01 (Exposed Helical Spring + Manual Lifting Handle Lever)
    # ------------------------------------------------------------------
    create_side_probe("PROBE_R201_AI01", root, (1.26, 1.95, 0.25), (1, 0, 0), mats, eq_id, "在线酸值探头 AI-01", "AI-01", insertion_len=0.30)
    create_side_probe("PROBE_R201_AI02", root, (1.26, 1.50, 0.25), (1, 0, 0), mats, eq_id, "在线过氧化值探头 AI-02", "AI-02", insertion_len=0.30)
    create_side_probe("PROBE_R201_AI03", root, (-1.26, 1.55, 0.25), (-1, 0, 0), mats, eq_id, "在线 pH/水分探头 AI-03", "AI-03", insertion_len=0.30)
    create_side_probe("PROBE_R201_MI01", root, (-0.36, 0.56, 0.34), (0, -1, 0), mats, eq_id, "釜底在线黏度/水分探头 MI-01", "MI-01", insertion_len=0.14, external_len=0.14)
    create_side_probe("PROBE_R201_VI01", root, (0.36, 0.56, 0.34), (0, -1, 0), mats, eq_id, "釜底在线振动/密度探头 VI-01", "VI-01", insertion_len=0.14, external_len=0.14)

    psv_pos = (1.02, 3.42, 0.25)
    bm = bmesh.new()
    add_bolted_flange(bm, Vector((0, 0, 0.022)), Vector((0, 0, 1)), pipe_r=0.075, flange_r=0.128, thickness=0.022, bolt_count=8, bolt_r=0.008, mat_flange=0, mat_bolt=1, segs=32)
    add_chamfered_disc(bm, Vector((0, 0, 0.11)), 0.090, 0.16, chamfer=0.008, segs=28, mat_idx=2)
    q_x = quat_align_z(Vector((1, 0, 0)))
    add_cylinder(bm, Vector((0.12, 0, 0.11)), 0.058, 0.068, 0.18, segs=24, mat_idx=2, axis_quat=q_x)
    add_bolted_flange(bm, Vector((0.21, 0, 0.11)), Vector((1, 0, 0)), pipe_r=0.058, flange_r=0.098, thickness=0.018, bolt_count=6, bolt_r=0.007, mat_flange=0, mat_bolt=1, segs=24)
    # Open 2-post yoke bonnet exposing bright stainless helical relief spring
    for sy in (-0.066, 0.066):
        add_cylinder(bm, Vector((0, sy, 0.30)), 0.014, 0.014, 0.26, segs=12, mat_idx=0)
    add_helical_coil(bm, (0.0, 0.0), r_helix=0.040, tube_r=0.009, z_start=0.20, z_end=0.39, turns=6.5, segs_per_turn=20, tube_segs=8, mat_idx=3)
    # Bonnet top cap + hinged manual relief test lifting handle lever (泄压手提柄)
    add_chamfered_disc(bm, Vector((0, 0, 0.44)), 0.074, 0.08, chamfer=0.006, segs=24, mat_idx=2)
    add_cylinder(bm, Vector((0, 0, 0.50)), 0.026, 0.026, 0.06, segs=16, mat_idx=0)
    # Hinged test lever bracket + angled pull handle arm + grip knob
    add_box(bm, Vector((-0.032, 0.0, 0.515)), (0.045, 0.032, 0.028), mat_idx=0)
    add_box(bm, Vector((-0.095, 0.0, 0.555)), (0.14, 0.016, 0.020), mat_idx=3, rot_euler=Euler((0.0, math.radians(-26), 0.0)))
    add_cylinder(bm, Vector((-0.155, 0.0, 0.585)), 0.014, 0.014, 0.045, segs=12, mat_idx=2, axis_quat=quat_align_z(Vector((0, 1, 0))))
    psv = finalize_bmesh_to_object(
        bm, "VALVE_R201_PSV01", [mats["flange_steel"], mats["bolt_dark"], mats["probe_red"], mats["internals"]],
        location_bl=three_to_bl(psv_pos), parent=root
    )
    set_node_extras(psv, equipment_id=eq_id, layer="instruments", subpart_label="顶部外露弹簧与手提柄安全阀 PSV-01", tag_id="PSV-01")

    bm = bmesh.new()
    add_cylinder(bm, Vector((0, 0, 0.0)), 0.055, 0.042, 0.036, segs=24, mat_idx=0)
    add_cylinder(bm, Vector((0, 0, 0.16)), 0.015, 0.015, 0.30, segs=14, mat_idx=0)
    add_chamfered_disc(bm, Vector((0, 0, 0.31)), 0.042, 0.018, chamfer=0.003, segs=20, mat_idx=1)
    psv_disc = finalize_bmesh_to_object(
        bm, "MOV_R201_PSV01_DISC", [mats["internals"], mats["probe_red"]],
        location_bl=three_to_bl((psv_pos[0], psv_pos[1] + 0.08, psv_pos[2])), parent=root
    )
    set_node_extras(
        psv_disc, equipment_id=eq_id, layer="instruments", movable_axis="Y",
        subpart_label="PSV-01 可抬升泄压阀芯", tag_id="PSV-01"
    )

    for name, pos, lbl in [
        ("METER_R201_PANEL", (-1.42, 2.05, 0.92), "R-201 现场微屏表头锚点"),
        ("STATUS_LAMP_R201_MOTORS", (0.0, 4.32, 0.25), "R-201 三电机双编码状态灯锚点"),
        ("NAMEPLATE_R201", (0.0, 2.75, 1.14), "R-201 设备铭牌锚点"),
    ]:
        e = create_empty(name, three_to_bl(pos), parent=root, display_size=0.10)
        set_node_extras(e, equipment_id=eq_id, layer="instruments", subpart_label=lbl)

    attach_unit_ports(root, origin, unit_ports)

    # 360° kinematic clearance assertions (>= 0.05 m everywhere!)
    radial_clr_center_to_homog = homog_x - (center_turbine_r + homog_head_r)
    vertical_clr_anchor_to_homog = (1.90 + homog_head_z_bot_local) - (1.90 - 0.92)
    radial_clr_homog_to_wall = r_in - (homog_x + homog_head_r)
    radial_clr_anchor_to_wall = r_in - anchor_r
    radial_clr_homog_to_baffles = (r_in - 0.102) - (homog_x + homog_head_r)
    assert radial_clr_center_to_homog >= 0.05, f"Center-to-homogenizer clash: {radial_clr_center_to_homog}"
    assert vertical_clr_anchor_to_homog >= 0.05, f"Anchor-to-homogenizer clash: {vertical_clr_anchor_to_homog}"
    assert radial_clr_homog_to_wall >= 0.15, f"Homogenizer-to-wall clash: {radial_clr_homog_to_wall}"
    assert radial_clr_anchor_to_wall >= 0.10, f"Anchor-to-wall clash: {radial_clr_anchor_to_wall}"
    assert radial_clr_homog_to_baffles >= 0.05, f"Homogenizer-to-baffle clash: {radial_clr_homog_to_baffles}"

    kinematic_report = {
        "centerTurbineToHomogenizerClearanceM": round(radial_clr_center_to_homog, 4),
        "anchorToHomogenizerVerticalClearanceM": round(vertical_clr_anchor_to_homog, 4),
        "homogenizerToInnerWallClearanceM": round(radial_clr_homog_to_wall, 4),
        "anchorToInnerWallClearanceM": round(radial_clr_anchor_to_wall, 4),
        "homogenizerToBafflesClearanceM": round(radial_clr_homog_to_baffles, 4),
        "passed": True,
    }
    return root, kinematic_report


def build_unit_settler(
    unit_cfg: dict[str, Any],
    unit_ports: list[dict[str, Any]],
    mats: dict[str, bpy.types.Material],
    has_offspec_inlet: bool,
) -> bpy.types.Object:
    eq_id = unit_cfg["equipmentId"]
    code = unit_cfg["code"]
    slug = code.replace("-", "")
    lg_tag = "LG-01" if slug == "S301" else "LG-02"
    lg_slug = lg_tag.replace("-", "")
    tic_tag = "TIC-02" if slug == "S301" else "TIC-03"
    origin = unit_cfg["originThree"]

    root = create_empty(unit_cfg["rootNode"], three_to_bl(origin))
    set_node_extras(root, equipment_id=eq_id, set_null_layer=True, subpart_label=f"{unit_cfg['name']} {code}")

    r_in, r_out = 0.72, 0.745
    z_bot, z_top = 0.90, 2.95
    r_jac_in, r_jac_out = 0.775, 0.798
    z_jac_bot, z_jac_top = 1.10, 2.75

    win_deg_l, win_deg_r = -108.0, -72.0
    win_z_bot, win_z_top = 1.02, 2.84

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -30.0, 210.0, segs=48, mat_idx=0)
    add_nozzle_with_flange(
        bm, three_to_bl((0.70, 1.41, 0.0)), three_to_bl((0.82, 1.41, 0.0)), 0.136 if slug == "S301" else 0.144,
        mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(bm, f"SHELL_BACK_{slug}", [mats["ss_shell"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label=f"{code} 后240°固定筒体")

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -150.0, win_deg_l, segs=16, mat_idx=0)
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, win_deg_r, -30.0, segs=16, mat_idx=0)
    add_arc_shell(bm, r_in, r_out, z_bot, win_z_bot, win_deg_l, win_deg_r, segs=12, mat_idx=0)
    add_arc_shell(bm, r_in, r_out, win_z_top, z_top, win_deg_l, win_deg_r, segs=12, mat_idx=0)
    obj = finalize_bmesh_to_object(bm, f"SHELL_CUT120_{slug}", [mats["ss_shell"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label=f"{code} 前120°可拆半壳")

    bm = bmesh.new()
    add_arc_shell(bm, r_jac_in, r_jac_out, z_jac_bot, z_jac_top, -30.0, 210.0, segs=48, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_top - 0.03, z_jac_top - 0.001, -30.0, 210.0, segs=48, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_bot + 0.001, z_jac_bot + 0.03, -30.0, 210.0, segs=48, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, f"JACKET_BACK_{slug}", [mats["ss_jacket"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="jacket", subpart_label=f"{code} 后240°保温夹套", tag_id=tic_tag)

    bm = bmesh.new()
    add_arc_shell(bm, r_jac_in, r_jac_out, z_jac_bot, z_jac_top, -150.0, win_deg_l - 2.0, segs=16, mat_idx=0)
    add_arc_shell(bm, r_jac_in, r_jac_out, z_jac_bot, z_jac_top, win_deg_r + 2.0, -30.0, segs=16, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_top - 0.03, z_jac_top - 0.001, -150.0, win_deg_l - 2.0, segs=16, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_top - 0.03, z_jac_top - 0.001, win_deg_r + 2.0, -30.0, segs=16, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_bot + 0.001, z_jac_bot + 0.03, -150.0, win_deg_l - 2.0, segs=16, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_jac_in - 0.001, z_jac_bot + 0.001, z_jac_bot + 0.03, win_deg_r + 2.0, -30.0, segs=16, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, f"JACKET_CUT120_{slug}", [mats["ss_jacket"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="jacket", subpart_label=f"{code} 前120°可拆保温夹套", tag_id=tic_tag)

    bm = bmesh.new()
    add_elliptical_head(bm, r_out, 0.025, 0.03, 0.17, z_top, is_bottom=False, segs=56, rings=14, mat_idx=0)
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 3.08, 0.0)), three_to_bl((0.0, 3.18, 0.0)), 0.144 if slug == "S301" else 0.136,
        mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    if has_offspec_inlet:
        add_nozzle_with_flange(
            bm, three_to_bl((-0.40, 3.06, 0.0)), three_to_bl((-0.40, 3.41, 0.0)), 0.128, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
        )
    add_lifting_lugs(bm, r_pos=0.58, z_base=3.05, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, f"HEAD_TOP_{slug}", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label=f"{code} 椭圆顶封头与进料法兰")

    bm = bmesh.new()
    add_conical_bottom(bm, r_out, 0.085, z_bot, 0.27, segs=56, mat_idx=0)
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 0.30, 0.0)), three_to_bl((0.0, 0.20, 0.0)), 0.128 if slug == "S301" else 0.120,
        mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(bm, f"CONE_BOTTOM_{slug}", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label=f"{code} 锥底排酶封头")

    add_support_legs_mesh(f"LEGS_{slug}", root, 0.79, 0.052, 1.14, mats, eq_id, f"{code} 落地支腿与加强筋")

    # SIGHT_FRAME_S301_LG01 / S302_LG02: Heavy double-row bolted stainless clamping bezel frame + dark gasket seat
    bm = bmesh.new()
    # mat 0: ss_head (polished stainless bezel), mat 1: flange_steel (backing seat), mat 2: bolt_dark, mat 3: gasket
    r_frm = r_out + 0.022
    for side_sign, deg in ((-1.0, win_deg_l), (1.0, win_deg_r)):
        ang = math.radians(deg + side_sign * 1.4)
        fx, fy = r_frm * math.cos(ang), r_frm * math.sin(ang)
        # Thick machined stainless clamping bar
        add_box(bm, Vector((fx, fy, 0.5 * (win_z_bot + win_z_top))), (0.064, 0.072, win_z_top - win_z_bot + 0.10), mat_idx=0, rot_euler=Euler((0, 0, ang)))
        # Inner dark elastomer gasket trim
        ang_in = math.radians(deg - side_sign * 0.4)
        add_box(bm, Vector(((r_out + 0.012) * math.cos(ang_in), (r_out + 0.012) * math.sin(ang_in), 0.5 * (win_z_bot + win_z_top))),
                (0.022, 0.016, win_z_top - win_z_bot + 0.02), mat_idx=3, rot_euler=Euler((0, 0, ang_in)))
        # Double-row staggered clamping bolts (2 rows x 10 bolts per side!)
        q_rad = quat_align_z(Vector((math.cos(ang), math.sin(ang), 0.0)))
        for row_d in (-1.2, 1.2):
            ang_b = math.radians(deg + side_sign * (1.4 + row_d * 0.9))
            bx, by = (r_frm + 0.036) * math.cos(ang_b), (r_frm + 0.036) * math.sin(ang_b)
            for k in range(10):
                bz = win_z_bot + 0.04 + k * ((win_z_top - win_z_bot - 0.08) / 9.0)
                add_cylinder(bm, Vector((bx, by, bz)), 0.0085, 0.0085, 0.022, segs=6, mat_idx=2, axis_quat=q_rad)
    # Heavy top & bottom arched stainless clamp headers + bolt rows
    add_arc_shell(bm, r_out - 0.008, r_out + 0.056, win_z_bot - 0.062, win_z_bot + 0.008, win_deg_l - 4.0, win_deg_r + 4.0, segs=18, mat_idx=0)
    add_arc_shell(bm, r_out - 0.008, r_out + 0.056, win_z_top - 0.008, win_z_top + 0.062, win_deg_l - 4.0, win_deg_r + 4.0, segs=18, mat_idx=0)
    for z_hdr in (win_z_bot - 0.032, win_z_top + 0.032):
        for k in range(5):
            ang_b = math.radians(win_deg_l + 3.0 + k * ((win_deg_r - win_deg_l - 6.0) / 4.0))
            q_rad = quat_align_z(Vector((math.cos(ang_b), math.sin(ang_b), 0.0)))
            add_cylinder(bm, Vector(((r_out + 0.060) * math.cos(ang_b), (r_out + 0.060) * math.sin(ang_b), z_hdr)),
                         0.009, 0.009, 0.024, segs=6, mat_idx=2, axis_quat=q_rad)
    obj = finalize_bmesh_to_object(
        bm, f"SIGHT_FRAME_{slug}_{lg_slug}",
        [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"], mats["gasket"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="instruments", subpart_label=f"{code} 双排螺栓不锈钢视窗压框 {lg_tag}", tag_id=lg_tag)

    bm = bmesh.new()
    add_arc_shell(bm, r_out - 0.004, r_out + 0.008, win_z_bot + 0.004, win_z_top - 0.004, win_deg_l + 1.2, win_deg_r - 1.2, segs=20, mat_idx=0, chamfer=0.0)
    obj = finalize_bmesh_to_object(bm, f"SIGHT_GLASS_{slug}_{lg_slug}", [mats["glass"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="instruments", subpart_label=f"{code} 高透硼硅观察视窗 {lg_tag}", tag_id=lg_tag)

    # BAFFLE_S301_INLET / S302_INLET: Conical umbrella anti-impingement diffuser + perforated collar + 3 tie rods
    bm = bmesh.new()
    add_cylinder(bm, three_to_bl((0.0, 2.88, 0.0)), 0.075, 0.075, 0.28, segs=24, mat_idx=0)
    # Conical umbrella diffuser hood (进料防冲伞板)
    add_cylinder(bm, three_to_bl((0.0, 2.68, 0.0)), 0.36, 0.08, 0.11, segs=36, mat_idx=0)
    add_chamfered_disc(bm, three_to_bl((0.0, 2.61, 0.0)), 0.365, 0.018, chamfer=0.004, segs=36, mat_idx=1)
    for k in range(3):
        ang = math.radians(k * 120)
        tx, ty = 0.26 * math.cos(ang), 0.26 * math.sin(ang)
        add_cylinder(bm, Vector((tx, ty, 2.86)), 0.012, 0.012, 0.46, segs=10, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, f"BAFFLE_{slug}_INLET", [mats["internals"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="internals", subpart_label=f"{code} 顶部进料防冲伞板")

    # DIP_PIPE_S301_OIL_DRAW / S302_OIL_DRAW: Smooth swept 90° elbow oil draw-off riser + flared collector funnel
    bm = bmesh.new()
    elbow_pts: list[Vector] = [three_to_bl((0.72, 1.41, 0.0)), three_to_bl((0.46, 1.41, 0.0))]
    # Smooth 90-deg circular elbow from (0.46, 1.41) curving up to (0.30, 1.57) with bend R=0.16
    for k in range(1, 10):
        phi = (math.pi / 2.0) * (k / 10.0)
        ex = 0.46 - 0.16 * math.sin(phi)
        ey = 1.57 - 0.16 * math.cos(phi)
        elbow_pts.append(three_to_bl((ex, ey, 0.0)))
    elbow_pts.append(three_to_bl((0.30, 1.57, 0.0)))
    elbow_pts.append(three_to_bl((0.30, 2.02, 0.0)))
    add_swept_tube(bm, elbow_pts, tube_r=0.048, tube_segs=20, mat_idx=0)
    # Flared upper-phase skimming funnel + rim ring
    add_cylinder(bm, three_to_bl((0.30, 2.08, 0.0)), 0.050, 0.155, 0.13, segs=32, mat_idx=0)
    add_arc_shell(bm, 0.145, 0.165, 2.135, 2.160, 0.0, 360.0, segs=32, mat_idx=1, center_xy=(0.30, 0.0))
    # Wall anchor clamp bracket
    add_chamfered_disc(bm, three_to_bl((0.68, 1.41, 0.0)), 0.088, 0.024, chamfer=0.004, segs=24, mat_idx=1, axis_quat=quat_align_z(Vector((1, 0, 0))))
    obj = finalize_bmesh_to_object(bm, f"DIP_PIPE_{slug}_OIL_DRAW", [mats["internals"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="internals", subpart_label=f"{code} 精细弯折中侧抽油伸入管")

    create_liquid_cylinder(f"LIQ_{slug}_ENZYME", root, (0.0, 1.42, 0.0), 0.69, 1.0, mats["liq_enzyme"], eq_id, f"{code} 下层甘油-酶相")
    create_liquid_cylinder(f"LIQ_{slug}_OIL", root, (0.0, 2.42, 0.0), 0.69, 1.0, mats["liq_gold"], eq_id, f"{code} 上层脱酸油相")
    create_liquid_cylinder(f"LIQ_{slug}_INTERFACE", root, (0.0, 1.92, 0.0), 0.695, 0.025, mats["liq_interface"], eq_id, f"{code} 油-酶分相界面层")

    for name, pos, lbl, tag in [
        (f"SIGHT_SCALE_{slug}_{lg_slug}", (0.28, 1.93, 0.80), f"{code} 视窗分相刻度尺锚点 {lg_tag}", lg_tag),
        (f"METER_{slug}_PANEL", (-0.88, 1.95, 0.56), f"{code} 现场微屏表头锚点", tic_tag),
        (f"NAMEPLATE_{slug}", (0.0, 2.98, 0.78), f"{code} 设备铭牌锚点", None),
    ]:
        e = create_empty(name, three_to_bl(pos), parent=root, display_size=0.09)
        set_node_extras(e, equipment_id=eq_id, layer="instruments", subpart_label=lbl, tag_id=tag)

    attach_unit_ports(root, origin, unit_ports)
    return root


def build_unit_v401(
    unit_cfg: dict[str, Any],
    unit_ports: list[dict[str, Any]],
    mats: dict[str, bpy.types.Material],
) -> bpy.types.Object:
    eq_id = unit_cfg["equipmentId"]
    origin = unit_cfg["originThree"]
    root = create_empty(unit_cfg["rootNode"], three_to_bl(origin))
    set_node_extras(root, equipment_id=eq_id, set_null_layer=True, subpart_label="甘油-酶回收罐 V-401")

    r_out, r_in = 0.64, 0.615
    z_bot, z_top = 0.76, 2.42

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -30.0, 210.0, segs=48, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.022, 0.765, 0.815, -30.0, 210.0, segs=48, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.022, 2.365, 2.415, -30.0, 210.0, segs=48, mat_idx=1)
    add_nozzle_with_flange(
        bm, three_to_bl((0.58, 1.11, 0.0)), three_to_bl((0.68, 1.11, 0.0)), 0.128, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(bm, "SHELL_BACK_V401", [mats["ss_shell"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-401 后240°固定筒体")

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -150.0, -30.0, segs=28, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.022, 0.765, 0.815, -150.0, -30.0, segs=28, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.022, 2.365, 2.415, -150.0, -30.0, segs=28, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "SHELL_CUT120_V401", [mats["ss_shell"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-401 前120°可拆半壳")

    bm = bmesh.new()
    add_elliptical_head(bm, r_out, 0.025, 0.03, 0.16, z_top, is_bottom=False, segs=56, rings=14, mat_idx=0)
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 2.52, 0.0)), three_to_bl((0.0, 2.61, 0.0)), 0.128, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    add_manway_cover_assembly(
        bm, three_to_bl((0.32, 2.62, 0.24)), Vector((0, 0, 1)), radius=0.10, mat_neck=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    add_lifting_lugs(bm, r_pos=0.50, z_base=2.50, mat_idx=1)
    for sx in (-0.28, 0.28):
        add_cylinder(bm, three_to_bl((sx, 2.68, 0.0)), 0.025, 0.025, 0.30, segs=16, mat_idx=1)
    add_box(bm, three_to_bl((0.0, 2.83, 0.0)), (0.64, 0.18, 0.036), mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "HEAD_TOP_V401", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-401 椭圆顶封头、人孔与电机支架")

    bm = bmesh.new()
    add_conical_bottom(bm, r_out, 0.08, z_bot, 0.42, segs=48, mat_idx=0)
    add_bolted_flange(bm, three_to_bl((0.0, 0.39, 0.0)), Vector((0, 0, -1)), pipe_r=0.06, flange_r=0.115, thickness=0.024, bolt_count=8, mat_flange=1, mat_bolt=2, segs=28)
    obj = finalize_bmesh_to_object(bm, "CONE_BOTTOM_V401", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-401 锥底与排空盲板")

    add_support_legs_mesh("LEGS_V401", root, 0.68, 0.048, 0.98, mats, eq_id, "V-401 落地支腿与加强筋")
    create_liquid_cylinder("LIQ_V401_ENZYME", root, (0.0, 1.575, 0.0), 0.57, 1.55, mats["liq_enzyme"], eq_id, "V-401 回收甘油-酶液")

    bm = bmesh.new()
    add_cylinder(bm, Vector((0, 0, 0.22)), 0.028, 0.028, 1.98, segs=20, mat_idx=0)
    add_chamfered_disc(bm, Vector((0, 0, -0.58)), 0.062, 0.10, chamfer=0.005, segs=24, mat_idx=1)
    for k in range(4):
        ang = math.radians(k * 90)
        bx, by = 0.20 * math.cos(ang), 0.20 * math.sin(ang)
        add_box(bm, Vector((bx, by, -0.58)), (0.34, 0.018, 0.11), mat_idx=0, rot_euler=Euler((math.radians(38), 0.0, ang)))
    shaft = finalize_bmesh_to_object(
        bm, "MOV_V401_AGITATOR_SHAFT", [mats["internals"], mats["flange_steel"]], location_bl=three_to_bl((0.0, 1.65, 0.0)), parent=root
    )
    set_node_extras(shaft, equipment_id=eq_id, layer="internals", movable_axis="Y", subpart_label="V-401 回收罐搅拌轴与叶轮")

    create_industrial_motor(
        "MOTOR_V401_TOP", root, (0.0, 2.85, 0.0), scale=0.86, mats=mats,
        equipment_id=eq_id, subpart_label="V-401 顶置防爆防沉淀搅拌电机", is_high_shear=True, has_gearbox=True
    )

    sl = create_empty("STATUS_LAMP_V401", three_to_bl((0.30, 3.05, 0.36)), parent=root, display_size=0.08)
    set_node_extras(sl, equipment_id=eq_id, layer="instruments", subpart_label="V-401 回收泵/搅拌状态灯锚点")
    np = create_empty("NAMEPLATE_V401", three_to_bl((0.0, 2.20, 0.66)), parent=root, display_size=0.10)
    set_node_extras(np, equipment_id=eq_id, layer="instruments", subpart_label="V-401 设备铭牌锚点")

    attach_unit_ports(root, origin, unit_ports)
    return root


def build_unit_v501(
    unit_cfg: dict[str, Any],
    unit_ports: list[dict[str, Any]],
    mats: dict[str, bpy.types.Material],
) -> bpy.types.Object:
    eq_id = unit_cfg["equipmentId"]
    origin = unit_cfg["originThree"]
    root = create_empty(unit_cfg["rootNode"], three_to_bl(origin))
    set_node_extras(root, equipment_id=eq_id, set_null_layer=True, subpart_label="成品罐 V-501")

    r_out, r_in = 0.86, 0.83
    z_bot, z_top = 0.94, 3.12

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -30.0, 210.0, segs=56, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.025, 0.945, 1.00, -30.0, 210.0, segs=56, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.025, 3.06, 3.115, -30.0, 210.0, segs=56, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "SHELL_BACK_V501", [mats["ss_shell"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-501 后240°固定筒体")

    bm = bmesh.new()
    add_arc_shell(bm, r_in, r_out, z_bot, z_top, -150.0, -30.0, segs=32, mat_idx=0)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.025, 0.945, 1.00, -150.0, -30.0, segs=32, mat_idx=1)
    add_arc_shell(bm, r_out + 0.001, r_out + 0.025, 3.06, 3.115, -150.0, -30.0, segs=32, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "SHELL_CUT120_V501", [mats["ss_shell"], mats["flange_steel"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-501 前120°可拆半壳")

    bm = bmesh.new()
    add_elliptical_head(bm, r_out, 0.03, 0.04, 0.22, z_top, is_bottom=False, segs=56, rings=14, mat_idx=0)
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 3.30, 0.0)), three_to_bl((0.0, 3.41, 0.0)), 0.144, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    add_manway_cover_assembly(
        bm, three_to_bl((0.36, 3.34, 0.32)), Vector((0, 0, 1)), radius=0.14, mat_neck=0, mat_flange=1, mat_bolt=2, bolt_count=10
    )
    add_nozzle_with_flange(
        bm, three_to_bl((-0.44, 3.26, 0.0)), three_to_bl((-0.44, 3.44, 0.0)), 0.085, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=6
    )
    add_lifting_lugs(bm, r_pos=0.68, z_base=3.22, mat_idx=1)
    obj = finalize_bmesh_to_object(bm, "HEAD_TOP_V501", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-501 椭圆顶封头、人孔与进料法兰")

    bm = bmesh.new()
    add_conical_bottom(bm, r_out, 0.09, z_bot, 0.27, segs=56, mat_idx=0)
    add_nozzle_with_flange(
        bm, three_to_bl((0.0, 0.30, 0.0)), three_to_bl((0.0, 0.20, 0.0)), 0.136, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=8
    )
    obj = finalize_bmesh_to_object(bm, "CONE_BOTTOM_V501", [mats["ss_head"], mats["flange_steel"], mats["bolt_dark"]], parent=root)
    set_node_extras(obj, equipment_id=eq_id, layer="shell", subpart_label="V-501 锥底与灌装总出口")

    add_support_legs_mesh("LEGS_V501", root, 0.90, 0.056, 1.16, mats, eq_id, "V-501 落地支腿与加强筋")
    create_liquid_cylinder("LIQ_V501_FINISHED_OIL", root, (0.0, 2.01, 0.0), 0.79, 2.10, mats["liq_gold"], eq_id, "V-501 合格脱酸成品油")

    bm = bmesh.new()
    add_nozzle_with_flange(
        bm, three_to_bl((0.80, 1.40, 0.15)), three_to_bl((0.95, 1.40, 0.15)), 0.09, mat_pipe=0, mat_flange=1, mat_bolt=2, bolt_count=6
    )
    add_chamfered_disc(bm, three_to_bl((0.98, 1.40, 0.15)), 0.044, 0.084, chamfer=0.004, segs=20, mat_idx=1)
    add_cylinder(bm, three_to_bl((0.98, 1.50, 0.15)), 0.012, 0.012, 0.12, segs=12, mat_idx=0)
    add_chamfered_disc(bm, three_to_bl((0.98, 1.56, 0.15)), 0.070, 0.016, chamfer=0.003, segs=24, mat_idx=3)
    add_cylinder(bm, three_to_bl((1.04, 1.34, 0.15)), 0.014, 0.012, 0.10, segs=12, mat_idx=0)
    obj = finalize_bmesh_to_object(
        bm, "SAMPLE_PORT_V501_S02", [mats["internals"], mats["flange_steel"], mats["bolt_dark"], mats["probe_red"]], parent=root
    )
    set_node_extras(obj, equipment_id=eq_id, layer="instruments", subpart_label="V-501 终检取样阀 S-02", tag_id="S-02")

    np = create_empty("NAMEPLATE_V501", three_to_bl((0.0, 2.85, 0.88)), parent=root, display_size=0.10)
    set_node_extras(np, equipment_id=eq_id, layer="instruments", subpart_label="V-501 设备铭牌锚点")

    attach_unit_ports(root, origin, unit_ports)
    return root


# =============================================================================
# 7. GLB Export, JSON Extras Patch & Manifest Generation
# =============================================================================

def patch_glb_explicit_extras(glb_path: Path, patch_map: dict[str, dict[str, Any]]) -> dict[str, Any]:
    raw = glb_path.read_bytes()
    magic, version, _total_len = struct.unpack_from("<4sII", raw, 0)
    assert magic == b"glTF" and version == 2, f"Invalid GLB header: {magic} v{version}"

    json_len, json_type = struct.unpack_from("<II", raw, 12)
    assert json_type == 0x4E4F534A, "First chunk must be JSON"
    json_start = 20
    json_end = json_start + json_len
    gltf = json.loads(raw[json_start:json_end].decode("utf-8"))
    rest = raw[json_end:]

    for node in gltf.get("nodes", []):
        name = node.get("name")
        if name in patch_map:
            extras = node.setdefault("extras", {})
            for k, v in patch_map[name].items():
                extras[k] = v

    new_json_bytes = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    pad = (4 - (len(new_json_bytes) % 4)) % 4
    new_json_bytes += b" " * pad

    new_total_len = 12 + 8 + len(new_json_bytes) + len(rest)
    out = bytearray()
    out += struct.pack("<4sII", b"glTF", 2, new_total_len)
    out += struct.pack("<II", len(new_json_bytes), 0x4E4F534A)
    out += new_json_bytes
    out += rest
    glb_path.write_bytes(bytes(out))
    return gltf


def compute_unit_bbox_three(root_obj: bpy.types.Object) -> dict[str, list[float]]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    min_t = [float("inf"), float("inf"), float("inf")]
    max_t = [float("-inf"), float("-inf"), float("-inf")]

    def visit(obj: bpy.types.Object) -> None:
        if obj.type == "MESH":
            eval_obj = obj.evaluated_get(depsgraph)
            mw = eval_obj.matrix_world
            for corner in eval_obj.bound_box:
                w = mw @ Vector(corner)
                tx, ty, tz = float(w.x), float(w.z), float(-w.y)
                min_t[0] = min(min_t[0], tx)
                min_t[1] = min(min_t[1], ty)
                min_t[2] = min(min_t[2], tz)
                max_t[0] = max(max_t[0], tx)
                max_t[1] = max(max_t[1], ty)
                max_t[2] = max(max_t[2], tz)
        for ch in obj.children:
            visit(ch)

    visit(root_obj)
    return {
        "min": [round(v, 4) for v in min_t],
        "max": [round(v, 4) for v in max_t],
    }


def main() -> None:
    print(f"[R01-DarkShowroom] Blender {bpy.app.version_string}")
    print(f"[R01-DarkShowroom] Repo root: {REPO_ROOT}")

    equipment_tree = json.loads(EQUIPMENT_TREE_PATH.read_text(encoding="utf-8"))
    ports_data = json.loads(PORTS_PATH.read_text(encoding="utf-8"))

    ports_by_eq: dict[str, list[dict[str, Any]]] = {}
    for p in ports_data["ports"]:
        ports_by_eq.setdefault(p["equipmentId"], []).append(p)

    reset_scene()
    mats = create_material_library()

    build_skid_and_platform(mats, ports_data)

    unit_roots: dict[str, bpy.types.Object] = {}
    kinematic_report: dict[str, Any] = {}

    for u in equipment_tree["units"]:
        eq_id = u["equipmentId"]
        u_ports = ports_by_eq.get(eq_id, [])
        if eq_id == "RAW_OIL_TANK":
            unit_roots[eq_id] = build_unit_v101(u, u_ports, mats)
        elif eq_id == "PREMIX_TANK":
            unit_roots[eq_id] = build_unit_v102(u, u_ports, mats)
        elif eq_id == "VACUUM_CONDENSER":
            unit_roots[eq_id] = build_unit_vc101(u, u_ports, mats)
        elif eq_id == "REACTOR_100L":
            unit_roots[eq_id], kinematic_report = build_unit_r201(u, u_ports, mats)
        elif eq_id == "SETTLER_1":
            unit_roots[eq_id] = build_unit_settler(u, u_ports, mats, has_offspec_inlet=True)
        elif eq_id == "SETTLER_2":
            unit_roots[eq_id] = build_unit_settler(u, u_ports, mats, has_offspec_inlet=False)
        elif eq_id == "RECOVERY_TANK":
            unit_roots[eq_id] = build_unit_v401(u, u_ports, mats)
        elif eq_id == "FINISHED_TANK":
            unit_roots[eq_id] = build_unit_v501(u, u_ports, mats)
        else:
            raise ValueError(f"Unknown equipmentId in contract: {eq_id}")

    bpy.context.view_layer.update()
    for obj in bpy.data.objects:
        sx, sy, sz = obj.scale
        assert abs(sx - 1.0) < 1e-6 and abs(sy - 1.0) < 1e-6 and abs(sz - 1.0) < 1e-6, (
            f"Unapplied scale on {obj.name}: {tuple(obj.scale)}"
        )

    BLEND_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    GLB_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_OUT_PATH))
    # Clean up Blender .blend1 auto-backup if created
    blend1 = BLEND_OUT_PATH.with_suffix(".blend1")
    if blend1.exists():
        blend1.unlink()
    print(f"[R01-DarkShowroom] Saved .blend: {BLEND_OUT_PATH} ({BLEND_OUT_PATH.stat().st_size:,} bytes)")

    bpy.ops.export_scene.gltf(
        filepath=str(GLB_OUT_PATH),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_extras=True,
        export_cameras=False,
        export_lights=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
    )

    gltf_json = patch_glb_explicit_extras(GLB_OUT_PATH, EXPLICIT_EXTRAS_PATCH)
    glb_size = GLB_OUT_PATH.stat().st_size
    assert glb_size < 3 * 1024 * 1024, f"GLB exceeded 3 MB showroom target: {glb_size:,} bytes"
    print(f"[R01-DarkShowroom] Exported .glb: {GLB_OUT_PATH} ({glb_size:,} bytes, {glb_size / (1024 * 1024):.3f} MB)")

    total_tris = 0
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            mesh = obj.data
            mesh.calc_loop_triangles()
            total_tris += len(mesh.loop_triangles)

    units_manifest = []
    for u in equipment_tree["units"]:
        eq_id = u["equipmentId"]
        u_obj = unit_roots[eq_id]
        measured_three = bl_to_three(u_obj.matrix_world.translation)
        units_manifest.append(
            {
                "equipmentId": eq_id,
                "code": u["code"],
                "rootNode": u["rootNode"],
                "expectedOriginThree": u["originThree"],
                "measuredOriginThree": measured_three,
                "bboxThree": compute_unit_bbox_three(u_obj),
            }
        )

    ports_manifest = []
    for p in ports_data["ports"]:
        p_name = f"PORT_{p['portId']}"
        p_obj = bpy.data.objects.get(p_name)
        assert p_obj is not None, f"Missing port object: {p_name}"
        mw = p_obj.matrix_world
        m_xyz = bl_to_three(mw.translation)
        bl_neg_y = (mw.to_3x3() @ Vector((0.0, -1.0, 0.0))).normalized()
        m_norm = bl_to_three(bl_neg_y)
        exp_xyz = p["xyz"]
        exp_norm = p["normal"]
        pos_err = math.dist(m_xyz, exp_xyz)
        dot = sum(a * b for a, b in zip(m_norm, exp_norm))
        ports_manifest.append(
            {
                "portId": p["portId"],
                "nodeName": p_name,
                "equipmentId": p["equipmentId"],
                "expectedXyz": exp_xyz,
                "measuredXyz": m_xyz,
                "positionErrorM": round(pos_err, 6),
                "expectedNormal": exp_norm,
                "measuredNormal": m_norm,
                "normalDot": round(dot, 6),
            }
        )

    manifest = {
        "schemaVersion": 1,
        "project": equipment_tree["project"],
        "edition": "dark-studio-showroom-v2",
        "blenderVersion": bpy.app.version_string,
        "scriptPath": "scripts/blender/build_pilot_plant.py",
        "scriptSha256": sha256_file(SCRIPT_PATH),
        "contractsSha256": {
            "equipmentTree": sha256_file(EQUIPMENT_TREE_PATH),
            "ports": sha256_file(PORTS_PATH),
        },
        "outputs": {
            "blend": "assets/source/reactor_pilot_100l.blend",
            "blendBytes": BLEND_OUT_PATH.stat().st_size,
            "glb": "public/models/reactor_pilot_100l.glb",
            "glbBytes": glb_size,
            "glbSizeMB": round(glb_size / (1024 * 1024), 4),
            "dracoEnabled": "KHR_draco_mesh_compression" in gltf_json.get("extensionsUsed", []),
        },
        "stats": {
            "gltfNodeCount": len(gltf_json.get("nodes", [])),
            "gltfMeshCount": len(gltf_json.get("meshes", [])),
            "gltfMaterialCount": len(gltf_json.get("materials", [])),
            "totalTriangles": total_tris,
        },
        "kinematicChecks": {
            "REACTOR_100L": kinematic_report,
        },
        "units": units_manifest,
        "ports": ports_manifest,
    }

    MANIFEST_OUT_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"[R01-DarkShowroom] Wrote manifest: {MANIFEST_OUT_PATH}")
    print(
        f"[R01-DarkShowroom] Summary: nodes={manifest['stats']['gltfNodeCount']}, "
        f"meshes={manifest['stats']['gltfMeshCount']}, "
        f"materials={manifest['stats']['gltfMaterialCount']}, "
        f"tris={total_tris:,}, glb={glb_size / 1048576:.3f} MB, draco={manifest['outputs']['dracoEnabled']}"
    )


if __name__ == "__main__":
    main()
