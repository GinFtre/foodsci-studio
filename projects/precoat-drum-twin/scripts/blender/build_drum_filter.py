#!/usr/bin/env python3
"""
Portfolio-Grade Parametric 3D Precision Mechanical CAD Builder for:
Diatomite Precoat Rotary Vacuum Drum Filter Digital Twin (precoat-drum-twin)

Target runtime: Blender 4.5 LTS (headless)
Run:
    & "C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe" --background --python scripts/blender/build_drum_filter.py

Reads:
    docs/contracts/equipment-tree.json
    docs/contracts/ports.json

Outputs:
    assets/source/precoat_drum_filter.blend
    public/models/precoat_drum_filter.glb   (glTF 2.0 Y-up + Draco)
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
# 1. Paths, Coordinate Helpers & Math Utilities
# =============================================================================

SCRIPT_PATH = Path(__file__).resolve()
REPO_ROOT = SCRIPT_PATH.parents[2]
CONTRACTS_DIR = REPO_ROOT / "docs" / "contracts"
EQUIPMENT_TREE_PATH = CONTRACTS_DIR / "equipment-tree.json"
PORTS_PATH = CONTRACTS_DIR / "ports.json"

BLEND_OUT_PATH = REPO_ROOT / "assets" / "source" / "precoat_drum_filter.blend"
GLB_OUT_PATH = REPO_ROOT / "public" / "models" / "precoat_drum_filter.glb"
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
    """Convert Three.js (X right, Y up, Z front) -> Blender (X right, Y back, Z up)."""
    return Vector((float(xyz[0]), -float(xyz[2]), float(xyz[1])))


def bl_to_three(vec: Vector) -> list[float]:
    """Convert Blender (X, Y, Z) -> Three.js (X, Z, -Y)."""
    return [round(float(vec.x), 6), round(float(vec.z), 6), round(float(-vec.y), 6)]


def port_normal_to_bl_quat(normal_three: list[float]) -> Quaternion:
    """Align glTF/Three.js local +Z with `normal_three` after export_yup=True."""
    n_bl = three_to_bl(normal_three).normalized()
    up_axis = "X" if abs(n_bl.z) > 0.99 else "Z"
    return n_bl.to_track_quat("-Y", up_axis)


def quat_align_z(vec: Vector) -> Quaternion:
    """Return a Quaternion aligning local +Z to `vec`."""
    n = vec.normalized()
    up_axis = "X" if abs(n.y) > 0.99 else "Y"
    return n.to_track_quat("Z", up_axis)


def quat_radial_x(theta_rad: float) -> Quaternion:
    """
    Right-handed local frame around the drum X-axis at polar angle `theta_rad`:
      local +X = (1, 0, 0)                  (strictly along drum X-axis!)
      local +Y = (0, sin(theta), cos(theta)) (tangential around drum)
      local +Z = (0, -cos(theta), sin(theta)) (radially outward from drum axis)
    """
    ca, sa = math.cos(theta_rad), math.sin(theta_rad)
    m = Matrix((
        (1.0, 0.0, 0.0),
        (0.0, sa, -ca),
        (0.0, ca, sa),
    ))
    return m.to_quaternion()


def drum_point_bl(x: float, r: float, theta_deg: float, origin_bl: Vector) -> Vector:
    """
    Point around the drum axis in local Blender coords relative to `origin_bl`.
    Three.js drum axis: (y = 1.65, z = 0).
    theta_deg = 0   -> Three +Z (front, scraper side), Blender -Y
    theta_deg = 90  -> Three +Y (top), Blender +Z
    theta_deg = 180 -> Three -Z (back), Blender +Y
    theta_deg = -90 -> Three -Y (bottom, trough), Blender -Z
    """
    rad = math.radians(theta_deg)
    ty = 1.65 + r * math.sin(rad)
    tz = r * math.cos(rad)
    return three_to_bl((x, ty, tz)) - origin_bl


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


# =============================================================================
# 2. Scene Reset & Portfolio Studio PBR Material Library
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
        # 0: Brushed 316L stainless steel (main shells, trough, stator, screw body)
        "ss_brushed": make_pbr_material("MAT_SS316L_BRUSHED", "#bcc8d4", 0.88, 0.30),
        # 1: Electropolished bright stainless steel (16 suction pipes, shaft, auger rim, spray header)
        "ss_polished": make_pbr_material("MAT_SS316L_POLISHED", "#e4edf6", 0.92, 0.18),
        # 2: Mirror-chrome linear shafts, ball screw & razor cutting bevel
        "chrome": make_pbr_material("MAT_CHROME_SHAFT", "#eef4fa", 0.96, 0.10),
        # 3: Industrial slate steel-blue enamel (calmer, desaturated matte finish)
        "steel_blue": make_pbr_material("MAT_STEEL_BLUE_FRAME", "#345068", 0.18, 0.58),
        # 4: Deep slate-navy motor & gearbox paint
        "motor_navy": make_pbr_material("MAT_MOTOR_NAVY", "#1f3245", 0.26, 0.42),
        # 5: Precision machined phosphor-bronze (valve wearplate, vac rotor, fittings)
        "bronze": make_pbr_material("MAT_BRONZE_WEARPLATE", "#c4883e", 0.86, 0.28),
        # 6: Dark carbon-graphite cavity & port bore recess
        "graphite": make_pbr_material("MAT_GRAPHITE_CAVITY", "#1c232b", 0.16, 0.72),
        # 7: Tungsten-carbide dark titanium gray (scraper blade body, dark alloy bolts)
        "carbide": make_pbr_material("MAT_CARBIDE_BLADE", "#28323e", 0.84, 0.26),
        # 8: Satin machined carbon/alloy steel (flanges, bezels, screw shaft pipe, carriage beam)
        "flange_satin": make_pbr_material("MAT_FLANGE_SATIN", "#5b6a7a", 0.80, 0.38),
        # 9: Industrial woven filter cloth (crisp cool mineral gray)
        "filter_cloth": make_pbr_material("MAT_FILTER_CLOTH", "#bfc8d2", 0.06, 0.80),
        # 10: 50 mm warm mineral sand diatomite precoat outer (refined off-white warm sand)
        "precoat": make_pbr_material("MAT_PRECOAT_DIATOMITE", "#d6c198", 0.00, 0.90),
        # 11: 50 mm precoat cut cross-section face (distinct darker toasted-sand cut cap)
        "precoat_cut": make_pbr_material("MAT_PRECOAT_CUT_FACE", "#b89b68", 0.00, 0.94),
        # 12: Rich matte plum-purple slurry filter cake outer (never neon lavender)
        "cake": make_pbr_material("MAT_CAKE_SLURRY", "#5e3a6e", 0.00, 0.90),
        # 13: Filter cake cut cross-section cap (deep plum cross-section)
        "cake_cut": make_pbr_material("MAT_CAKE_CUT_FACE", "#472757", 0.00, 0.94),
        # 14: High-clarity borosilicate sight glass / polycarbonate cover
        "glass": make_pbr_material(
            "MAT_GLASS_CLEAR", "#d8f0fc", 0.04, 0.05, alpha=0.22, double_sided=True
        ),
        # 15: Understated matte cool-gray stainless for simplified auxiliary units
        "aux_matte": make_pbr_material("MAT_AUX_MATTE", "#d2dae2", 0.38, 0.48),
        # 16: Precision crimson accent (gauge collar, safety limit switch)
        "accent_red": make_pbr_material("MAT_ACCENT_RED", "#c53a3a", 0.25, 0.34),
        # 17: Copper-brass warm accent for suction pipe clamping collars
        "copper": make_pbr_material("MAT_COPPER_ACCENT", "#b86b35", 0.86, 0.26),
    }


MAT_ORDER = [
    "ss_brushed",    # 0
    "ss_polished",   # 1
    "chrome",        # 2
    "steel_blue",    # 3
    "motor_navy",    # 4
    "bronze",        # 5
    "graphite",      # 6
    "carbide",       # 7
    "flange_satin",  # 8
    "filter_cloth",  # 9
    "precoat",       # 10
    "precoat_cut",   # 11
    "cake",          # 12
    "cake_cut",      # 13
    "glass",         # 14
    "aux_matte",     # 15
    "accent_red",    # 16
    "copper",        # 17
]
M = {name: idx for idx, name in enumerate(MAT_ORDER)}


# =============================================================================
# 3. Object Creation & Precision BMesh Primitives
# =============================================================================

EXPLICIT_EXTRAS_PATCH: dict[str, dict[str, Any]] = {}


def set_node_extras(
    obj: bpy.types.Object,
    *,
    part_id: str | None = None,
    unit_id: str | None = None,
    role: str | None = None,
    layer: str | None = None,
    port_id: str | None = None,
    non_pickable: bool = False,
) -> None:
    patch: dict[str, Any] = {}
    if part_id is not None:
        obj["partId"] = part_id
    if unit_id is not None:
        obj["unitId"] = unit_id
    if role is not None:
        obj["role"] = role
    if layer is not None:
        obj["layer"] = layer
    if port_id is not None:
        obj["portId"] = port_id
    if non_pickable:
        obj["nonPickable"] = True
        patch["nonPickable"] = True
    if patch:
        EXPLICIT_EXTRAS_PATCH[obj.name] = patch


def create_empty(
    name: str,
    location_bl: Vector,
    rotation_quat: Quaternion | None = None,
    display_size: float = 0.08,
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
    return obj


def finalize_bmesh_to_object(
    bm: bmesh.types.BMesh,
    name: str,
    mats_dict: dict[str, bpy.types.Material],
    location_bl: Vector = Vector((0.0, 0.0, 0.0)),
    sharp_angle_deg: float = 32.0,
) -> bpy.types.Object:
    """Finalize BMesh with outward normals, clean UVs, smooth shading + sharp edge split, pruned materials."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()

    # Track only actually used material indices so exported glTF primitives stay lean
    used_indices = sorted({f.material_index for f in bm.faces})
    remap = {old_i: new_i for new_i, old_i in enumerate(used_indices)}
    for f in bm.faces:
        f.material_index = remap[f.material_index]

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

    for old_i in used_indices:
        mesh.materials.append(mats_dict[MAT_ORDER[old_i]])

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location_bl
    obj.scale = (1.0, 1.0, 1.0)
    return obj


def _assign_mat(faces: list[bmesh.types.BMFace], mat_idx: int) -> None:
    for f in faces:
        f.material_index = mat_idx


def add_box(
    bm: bmesh.types.BMesh,
    center: Vector,
    size_xyz: tuple[float, float, float],
    mat_idx: int = 0,
    rot_euler: Euler | None = None,
    rot_quat: Quaternion | None = None,
) -> None:
    if rot_quat is not None:
        rot = rot_quat.to_matrix().to_4x4()
    elif rot_euler is not None:
        rot = rot_euler.to_matrix().to_4x4()
    else:
        rot = Matrix.Identity(4)
    scale_m = Matrix.Diagonal((size_xyz[0], size_xyz[1], size_xyz[2], 1.0))
    mat = Matrix.Translation(center) @ rot @ scale_m
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = set(ret["verts"])
    faces = [f for f in bm.faces if all(v in verts for v in f.verts)]
    _assign_mat(faces, mat_idx)


def add_beveled_box(
    bm: bmesh.types.BMesh,
    center: Vector,
    size_xyz: tuple[float, float, float],
    bevel: float = 0.005,
    mat_idx: int = 0,
    rot_euler: Euler | None = None,
    rot_quat: Quaternion | None = None,
) -> None:
    """Machined box with crisp 1-segment chamfered edges."""
    min_dim = min(size_xyz)
    bv = min(bevel, min_dim * 0.25)
    if bv < 1e-4:
        add_box(bm, center, size_xyz, mat_idx=mat_idx, rot_euler=rot_euler, rot_quat=rot_quat)
        return
    if rot_quat is not None:
        rot = rot_quat.to_matrix().to_4x4()
    elif rot_euler is not None:
        rot = rot_euler.to_matrix().to_4x4()
    else:
        rot = Matrix.Identity(4)
    scale_m = Matrix.Diagonal((size_xyz[0], size_xyz[1], size_xyz[2], 1.0))
    mat = Matrix.Translation(center) @ rot @ scale_m
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = set(ret["verts"])
    edges = [e for e in bm.edges if all(v in verts for v in e.verts)]
    res = bmesh.ops.bevel(
        bm,
        geom=edges,
        offset=bv,
        offset_type="OFFSET",
        segments=1,
        profile=0.5,
        affect="EDGES",
        clamp_overlap=True,
    )
    all_verts = verts | set(res.get("verts", []))
    faces = [f for f in bm.faces if all(v in all_verts for v in f.verts)]
    _assign_mat(faces, mat_idx)


def add_beveled_box_three(
    bm: bmesh.types.BMesh,
    center_bl: Vector,
    size_three_xyz: tuple[float, float, float],
    bevel: float = 0.005,
    mat_idx: int = 0,
    rot_euler: Euler | None = None,
    rot_quat: Quaternion | None = None,
) -> None:
    """Machined box taking intuitive Three.js (width_X, height_Y, depth_Z) dimensions."""
    sx, sy_h, sz_d = size_three_xyz
    add_beveled_box(bm, center_bl, (sx, sz_d, sy_h), bevel=bevel, mat_idx=mat_idx, rot_euler=rot_euler, rot_quat=rot_quat)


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


def add_cylinder_between(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    r0: float,
    r1: float | None = None,
    segs: int = 24,
    mat_idx: int = 0,
    cap_ends: bool = True,
) -> None:
    vec = p1 - p0
    length = vec.length
    if length < 1e-5:
        return
    if r1 is None:
        r1 = r0
    add_cylinder(
        bm,
        0.5 * (p0 + p1),
        r0,
        r1,
        length,
        segs=segs,
        mat_idx=mat_idx,
        axis_quat=quat_align_z(vec),
        cap_ends=cap_ends,
    )


def add_chamfered_disc(
    bm: bmesh.types.BMesh,
    center: Vector,
    radius: float,
    height: float,
    chamfer: float = 0.004,
    segs: int = 40,
    mat_idx: int = 0,
    axis_quat: Quaternion | None = None,
) -> None:
    """Machined cylindrical disc with crisp 45-degree chamfered top & bottom rims."""
    ch = min(chamfer, height * 0.28, radius * 0.18)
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
        ring = [
            bm.verts.new(xform @ Vector((r * math.cos(2.0 * math.pi * i / segs), r * math.sin(2.0 * math.pi * i / segs), z)))
            for i in range(segs)
        ]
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


def add_hollow_ring_x(
    bm: bmesh.types.BMesh,
    x0: float,
    x1: float,
    r_inner: float,
    r_outer: float,
    theta_start_deg: float,
    theta_end_deg: float,
    segs: int = 48,
    mat_outer: int = 0,
    mat_cut: int | None = None,
    center_bl: Vector = Vector((0.0, 0.0, 0.0)),
    chamfer: float = 0.0025,
    axial_grooves: int = 0,
    groove_amp: float = 0.0,
) -> None:
    """
    Build a solid thick-walled cylindrical arc shell along the X-axis (drum concentric!).
    theta_deg: 0 = Blender -Y (Three +Z front), 90 = Blender +Z (Three +Y top).
    """
    if mat_cut is None:
        mat_cut = mat_outer
    span = theta_end_deg - theta_start_deg
    full_circle = abs(abs(span) - 360.0) < 1e-4
    n_pts = segs if full_circle else segs + 1
    ch = min(chamfer, (r_outer - r_inner) * 0.25, abs(x1 - x0) * 0.15)

    # Profile in (r, x) space
    if axial_grooves > 0 and groove_amp > 1e-5:
        prof: list[tuple[float, float]] = [(r_inner, x0), (r_outer - ch, x0), (r_outer, x0 + ch)]
        for g in range(1, axial_grooves):
            t = g / axial_grooves
            gx = x0 + ch + (x1 - x0 - 2 * ch) * t
            dr = groove_amp if (g % 2 == 1) else 0.0
            prof.append((r_outer - dr, gx))
        prof.extend([(r_outer, x1 - ch), (r_outer - ch, x1), (r_inner, x1)])
    elif ch > 1e-4:
        prof = [
            (r_inner, x0),
            (r_outer - ch, x0),
            (r_outer, x0 + ch),
            (r_outer, x1 - ch),
            (r_outer - ch, x1),
            (r_inner, x1),
        ]
    else:
        prof = [
            (r_inner, x0),
            (r_outer, x0),
            (r_outer, x1),
            (r_inner, x1),
        ]
    m = len(prof)
    cx, cy, cz = center_bl.x, center_bl.y, center_bl.z

    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(n_pts):
        t = i / segs
        ang = math.radians(theta_start_deg + span * t)
        ca, sa = math.cos(ang), math.sin(ang)
        # In Blender coords: Three +Z is Blender -Y, Three +Y is Blender +Z
        ring = [bm.verts.new((cx + px, cy - r * ca, cz + r * sa)) for r, px in prof]
        rings.append(ring)

    for i in range(segs):
        j = (i + 1) % n_pts
        for p in range(m):
            pn = (p + 1) % m
            f = bm.faces.new((rings[i][p], rings[j][p], rings[j][pn], rings[i][pn]))
            # End faces (x0 or x1) use mat_cut if they are the cut wall, else mat_outer
            if p == 0 or p == m - 2:
                f.material_index = mat_cut
            else:
                f.material_index = mat_outer

    if not full_circle:
        f0 = bm.faces.new(rings[0])
        f0.material_index = mat_cut
        f1 = bm.faces.new(list(reversed(rings[-1])))
        f1.material_index = mat_cut


def add_arc_shell_z(
    bm: bmesh.types.BMesh,
    r_inner: float,
    r_outer: float,
    z_bot: float,
    z_top: float,
    deg_start: float,
    deg_end: float,
    segs: int = 44,
    mat_idx: int = 0,
    center_xy: tuple[float, float] = (0.0, 0.0),
    chamfer: float = 0.003,
) -> None:
    """Vertical cylindrical arc shell along Blender Z-axis (Three Y-axis). deg=0 is +X, deg=-90 is Blender -Y (Three +Z front)."""
    cx, cy = center_xy
    span = deg_end - deg_start
    full_circle = abs(abs(span) - 360.0) < 1e-4
    n_pts = segs if full_circle else segs + 1
    ch = min(chamfer, (r_outer - r_inner) * 0.25, abs(z_top - z_bot) * 0.15)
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
        prof = [(r_inner, z_bot), (r_outer, z_bot), (r_outer, z_top), (r_inner, z_top)]
    m = len(prof)
    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(n_pts):
        ang = math.radians(deg_start + span * (i / segs))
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


def add_elliptical_head_z(
    bm: bmesh.types.BMesh,
    r_outer: float,
    straight_h: float,
    crown_h: float,
    z_base: float,
    is_bottom: bool = False,
    segs: int = 44,
    rings: int = 10,
    mat_idx: int = 0,
    center_xy: tuple[float, float] = (0.0, 0.0),
) -> None:
    """2:1 elliptical dished head along Blender Z-axis."""
    cx, cy = center_xy
    sign = -1.0 if is_bottom else 1.0
    profile: list[tuple[float, float]] = [(r_outer, z_base)]
    if straight_h > 1e-4:
        profile.append((r_outer, z_base + sign * straight_h))
    z_knuckle = z_base + sign * straight_h
    for k in range(1, rings):
        phi = (math.pi / 2.0) * (k / rings)
        profile.append((max(r_outer * math.cos(phi), 0.004), z_knuckle + sign * crown_h * math.sin(phi)))
    apex_z = z_knuckle + sign * crown_h
    ring_verts = [
        [bm.verts.new((cx + r * math.cos(2 * math.pi * i / segs), cy + r * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)]
        for r, z in profile
    ]
    apex_v = bm.verts.new((cx, cy, apex_z))
    base_v = bm.verts.new((cx, cy, z_base))
    faces: list[bmesh.types.BMFace] = []
    for k in range(len(ring_verts) - 1):
        r0, r1 = ring_verts[k], ring_verts[k + 1]
        for i in range(segs):
            j = (i + 1) % segs
            faces.append(bm.faces.new((r0[i], r0[j], r1[j], r1[i]) if not is_bottom else (r0[j], r0[i], r1[i], r1[j])))
    last_ring = ring_verts[-1]
    first_ring = ring_verts[0]
    for i in range(segs):
        j = (i + 1) % segs
        faces.append(bm.faces.new((last_ring[i], last_ring[j], apex_v) if not is_bottom else (last_ring[j], last_ring[i], apex_v)))
        faces.append(bm.faces.new((first_ring[j], first_ring[i], base_v) if not is_bottom else (first_ring[i], first_ring[j], base_v)))
    _assign_mat(faces, mat_idx)


def add_swept_tube(
    bm: bmesh.types.BMesh,
    points: list[Vector],
    radius: float,
    segs: int = 14,
    mat_idx: int = 1,
    cap_start: bool = True,
    cap_end: bool = True,
) -> None:
    """Sweep a circular tube along a smooth 3D polyline using parallel-transport frames."""
    if len(points) < 2:
        return
    # Compute smooth tangents
    tangents: list[Vector] = []
    for i in range(len(points)):
        if i == 0:
            t = (points[1] - points[0]).normalized()
        elif i == len(points) - 1:
            t = (points[-1] - points[-2]).normalized()
        else:
            t = (points[i + 1] - points[i - 1]).normalized()
        tangents.append(t)

    # Initial normal frame
    t0 = tangents[0]
    ref = Vector((1, 0, 0)) if abs(t0.x) < 0.8 else Vector((0, 0, 1))
    n = (ref - ref.dot(t0) * t0).normalized()
    b = t0.cross(n).normalized()

    rings: list[list[bmesh.types.BMVert]] = []
    for i, pt in enumerate(points):
        ti = tangents[i]
        if i > 0:
            q = tangents[i - 1].rotation_difference(ti)
            n = (q @ n).normalized()
            n = (n - n.dot(ti) * ti).normalized()
            b = ti.cross(n).normalized()
        ring = []
        for s in range(segs):
            ang = 2.0 * math.pi * s / segs
            offset = (math.cos(ang) * n + math.sin(ang) * b) * radius
            ring.append(bm.verts.new(pt + offset))
        rings.append(ring)

    faces: list[bmesh.types.BMFace] = []
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            faces.append(bm.faces.new((r0[s], r0[sn], r1[sn], r1[s])))
    if cap_start:
        c0 = bm.verts.new(points[0])
        for s in range(segs):
            sn = (s + 1) % segs
            faces.append(bm.faces.new((rings[0][sn], rings[0][s], c0)))
    if cap_end:
        c1 = bm.verts.new(points[-1])
        for s in range(segs):
            sn = (s + 1) % segs
            faces.append(bm.faces.new((rings[-1][s], rings[-1][sn], c1)))
    _assign_mat(faces, mat_idx)


def add_flanged_nozzle(
    bm: bmesh.types.BMesh,
    port_xyz_three: list[float],
    normal_three: list[float],
    diameter: float,
    neck_length: float,
    origin_bl: Vector,
    mat_neck: int = 0,
    mat_flange: int = 8,
    mat_bolt: int = 7,
    bolt_count: int = 6,
) -> None:
    """
    Build a precision raised-face bolted pipe flange whose outer mating face lands
    EXACTLY on `port_xyz_three` (millimeter-accurate docking with ports.json!).
    """
    p_face = three_to_bl(port_xyz_three) - origin_bl
    n_bl = three_to_bl(normal_three).normalized()
    q = quat_align_z(n_bl)

    r_pipe = diameter * 0.5
    r_flange = max(r_pipe * 1.72, r_pipe + 0.022)
    t_flange = max(0.012, min(0.020, diameter * 0.22))
    t_rf = 0.003

    # Raised face landing flush at p_face
    add_cylinder(bm, p_face - n_bl * (t_rf * 0.5), r_pipe * 1.28, r_pipe * 1.28, t_rf, segs=24, mat_idx=mat_flange, axis_quat=q)
    # Main flange disc behind raised face
    add_chamfered_disc(bm, p_face - n_bl * (t_rf + t_flange * 0.5), r_flange, t_flange, chamfer=0.0025, segs=28, mat_idx=mat_flange, axis_quat=q)
    # Pipe neck extending back into vessel/equipment body
    if neck_length > 0.002:
        add_cylinder(
            bm,
            p_face - n_bl * (t_rf + t_flange + neck_length * 0.5),
            r_pipe,
            r_pipe,
            neck_length + 0.004,
            segs=24,
            mat_idx=mat_neck,
            axis_quat=q,
        )
    # Dark inner bore cue at port face
    add_cylinder(bm, p_face - n_bl * 0.001, r_pipe * 0.78, r_pipe * 0.78, 0.0025, segs=20, mat_idx=M["graphite"], axis_quat=q)

    # Hex bolt ring on flange
    r_bolt_circle = 0.5 * (r_pipe * 1.32 + r_flange * 0.94)
    r_bolt = max(0.004, min(0.007, diameter * 0.085))
    rot_m = q.to_matrix()
    for i in range(bolt_count):
        ang = 2.0 * math.pi * i / bolt_count + math.pi / bolt_count
        local_off = Vector((r_bolt_circle * math.cos(ang), r_bolt_circle * math.sin(ang), -(t_rf + t_flange * 0.5)))
        b_pos = p_face + (rot_m @ local_off)
        add_cylinder(bm, b_pos, r_bolt, r_bolt, t_flange + 0.012, segs=6, mat_idx=mat_bolt, axis_quat=q)


def add_bolt_circle(
    bm: bmesh.types.BMesh,
    center: Vector,
    axis_vec: Vector,
    circle_radius: float,
    bolt_radius: float,
    bolt_height: float,
    count: int,
    mat_idx: int = 7,
    phase_rad: float = 0.0,
) -> None:
    q = quat_align_z(axis_vec)
    rot_m = q.to_matrix()
    for i in range(count):
        ang = 2.0 * math.pi * i / count + phase_rad
        pos = center + rot_m @ Vector((circle_radius * math.cos(ang), circle_radius * math.sin(ang), 0.0))
        add_cylinder(bm, pos, bolt_radius, bolt_radius, bolt_height, segs=6, mat_idx=mat_idx, axis_quat=q)


def add_helical_spring(
    bm: bmesh.types.BMesh,
    p_start: Vector,
    axis_vec: Vector,
    coil_radius: float,
    wire_radius: float,
    length: float,
    turns: float = 5.5,
    steps_per_turn: int = 16,
    mat_idx: int = 8,
) -> None:
    """Real 3D coiled helical compression spring."""
    q = quat_align_z(axis_vec)
    rot_m = q.to_matrix()
    total_steps = int(turns * steps_per_turn)
    pts: list[Vector] = []
    for i in range(total_steps + 1):
        t = i / total_steps
        ang = 2.0 * math.pi * turns * t
        local = Vector((coil_radius * math.cos(ang), coil_radius * math.sin(ang), length * t))
        pts.append(p_start + rot_m @ local)
    add_swept_tube(bm, pts, wire_radius, segs=8, mat_idx=mat_idx, cap_start=True, cap_end=True)


def add_finned_motor(
    bm: bmesh.types.BMesh,
    center: Vector,
    axis_vec: Vector,
    radius: float,
    length: float,
    mat_body: int = 4,
    mat_accent: int = 8,
    fin_count: int = 14,
    add_jbox: bool = True,
) -> None:
    """Realistic industrial VFD electric motor with radial cooling fins, fan cowl, and terminal box."""
    q = quat_align_z(axis_vec)
    rot_m = q.to_matrix()
    # Core stator barrel
    add_chamfered_disc(bm, center, radius * 0.90, length * 0.72, chamfer=0.005, segs=28, mat_idx=mat_body, axis_quat=q)
    # Radial cooling fins
    for i in range(fin_count):
        ang = 2.0 * math.pi * i / fin_count
        fin_pos = center + rot_m @ Vector((radius * 0.94 * math.cos(ang), radius * 0.94 * math.sin(ang), 0.0))
        fin_q = q @ Quaternion((0, 0, 1), ang)
        add_box(bm, fin_pos, (radius * 0.16, 0.007, length * 0.64), mat_idx=mat_body, rot_quat=fin_q)
    # Front drive-end shield
    add_chamfered_disc(
        bm,
        center + rot_m @ Vector((0, 0, -length * 0.40)),
        radius * 0.96,
        length * 0.14,
        chamfer=0.006,
        segs=28,
        mat_idx=mat_accent,
        axis_quat=q,
    )
    # Rear fan cowl
    add_chamfered_disc(
        bm,
        center + rot_m @ Vector((0, 0, length * 0.42)),
        radius * 0.95,
        length * 0.18,
        chamfer=0.012,
        segs=28,
        mat_idx=mat_body,
        axis_quat=q,
    )
    # Top junction terminal box
    if add_jbox:
        up_bl = Vector((0, 0, 1))
        n = axis_vec.normalized()
        top_dir = (up_bl - up_bl.dot(n) * n)
        if top_dir.length < 0.1:
            top_dir = Vector((0, -1, 0))
        top_dir.normalize()
        j_pos = center + top_dir * (radius * 1.02)
        add_beveled_box(bm, j_pos, (radius * 0.58, radius * 0.58, radius * 0.42), bevel=0.005, mat_idx=mat_body)


# =============================================================================
# 4. CORE HERO: ROTARY VACUUM DRUM FILTER (21 Precision Nodes)
# =============================================================================

def build_drum_frame_base(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """DRUM_FRAME_BASE: Heavy steel-blue industrial channel frame, ribbed cast bearing pedestals, leveling feet."""
    origin_bl = three_to_bl([0.0, 0.82, 0.0])
    bm = bmesh.new()

    def pt(tx: float, ty: float, tz: float) -> Vector:
        return three_to_bl((tx, ty, tz)) - origin_bl

    # 1. Ground longitudinal I-beam / C-channel skids (front & back, leaving x=0 drain path clear!)
    for tz in (-0.70, 0.70):
        add_beveled_box_three(bm, pt(0.0, 0.12, tz), (2.68, 0.11, 0.05), bevel=0.004, mat_idx=M["steel_blue"])
        add_beveled_box_three(bm, pt(0.0, 0.18, tz), (2.70, 0.025, 0.12), bevel=0.003, mat_idx=M["steel_blue"])
        add_beveled_box_three(bm, pt(0.0, 0.06, tz), (2.70, 0.025, 0.12), bevel=0.003, mat_idx=M["steel_blue"])

    # 2. Cross-tie beams (left, right, and flanking x=0 so bottom drain at x=0 is 100% clear)
    for tx in (-1.26, -0.98, -0.42, 0.42, 0.98, 1.26):
        add_beveled_box_three(bm, pt(tx, 0.12, 0.0), (0.09, 0.11, 1.40), bevel=0.004, mat_idx=M["steel_blue"])

    # 3. 6 Heavy-duty stainless leveling feet & anchor plates at y = 0.0
    for tx in (-1.24, 0.0, 1.24):
        for tz in (-0.70, 0.70):
            add_chamfered_disc(bm, pt(tx, 0.014, tz), 0.085, 0.028, chamfer=0.004, segs=24, mat_idx=M["flange_satin"])
            add_cylinder(bm, pt(tx, 0.045, tz), 0.024, 0.024, 0.045, segs=16, mat_idx=M["ss_polished"])
            add_bolt_circle(bm, pt(tx, 0.028, tz), Vector((0, 0, 1)), 0.062, 0.008, 0.016, 4, mat_idx=M["carbide"])

    # 4. Left & Right Heavy A-Frame Bearing Pedestals (x = -1.00 and x = +1.00, rising to shaft y = 1.65)
    for side in (-1.0, 1.0):
        px = side * 1.00
        # Twin sloped pedestal legs
        for tz_bot, tz_top in ((-0.66, -0.18), (0.66, 0.18)):
            p0 = pt(px, 0.18, tz_bot)
            p1 = pt(px, 1.46, tz_top)
            v = p1 - p0
            q = quat_align_z(v)
            add_beveled_box(bm, 0.5 * (p0 + p1), (0.11, 0.13, v.length), bevel=0.005, mat_idx=M["steel_blue"], rot_quat=q)
            add_beveled_box_three(bm, pt(px, 0.42, tz_bot * 0.78), (0.04, 0.42, 0.16), bevel=0.003, mat_idx=M["steel_blue"])

        # Horizontal tie brace between pedestal legs
        add_beveled_box_three(bm, pt(px, 0.88, 0.0), (0.09, 0.08, 0.82), bevel=0.004, mat_idx=M["steel_blue"])
        # Top machined bearing mounting table (y = 1.44..1.49)
        add_beveled_box_three(bm, pt(px, 1.465, 0.0), (0.16, 0.05, 0.54), bevel=0.004, mat_idx=M["flange_satin"])

        # Cast split plummer-block pillow bearing housing around shaft (y = 1.65, z = 0)
        x_axis = Vector((1, 0, 0))
        add_beveled_box_three(bm, pt(px, 1.56, 0.0), (0.14, 0.15, 0.46), bevel=0.006, mat_idx=M["steel_blue"])
        add_hollow_ring_x(
            bm, -0.062, 0.062, 0.146, 0.215, 0.0, 360.0, segs=36,
            mat_outer=M["steel_blue"], mat_cut=M["flange_satin"], center_bl=pt(px, 1.65, 0.0), chamfer=0.006
        )
        add_hollow_ring_x(
            bm, -0.068, 0.068, 0.143, 0.162, 0.0, 360.0, segs=36,
            mat_outer=M["bronze"], center_bl=pt(px, 1.65, 0.0), chamfer=0.002
        )
        for tz_ear in (-0.23, 0.23):
            add_beveled_box_three(bm, pt(px, 1.65, tz_ear), (0.11, 0.06, 0.08), bevel=0.004, mat_idx=M["flange_satin"])
            add_cylinder(bm, pt(px, 1.66, tz_ear), 0.014, 0.014, 0.12, segs=6, mat_idx=M["carbide"])
        add_cylinder(bm, pt(px, 1.88, 0.0), 0.012, 0.009, 0.04, segs=12, mat_idx=M["bronze"])
        add_bolt_circle(bm, pt(px + side * 0.066, 1.65, 0.0), x_axis, 0.185, 0.007, 0.014, 8, mat_idx=M["carbide"])

    # 5. Twin U-trough support saddles (at x = ±0.72, cradling trough outer R=0.89 cleanly)
    for tx in (-0.72, 0.72):
        for tz in (-0.54, 0.54):
            y_touch = 1.65 - math.sqrt(max(0.01, 0.89 * 0.89 - tz * tz))
            h_col = y_touch - 0.18
            add_beveled_box_three(bm, pt(tx, 0.18 + h_col * 0.5, tz), (0.07, h_col, 0.07), bevel=0.004, mat_idx=M["steel_blue"])
        add_hollow_ring_x(
            bm, -0.045, 0.045, 0.892, 0.922, -130.0, -52.0, segs=24,
            mat_outer=M["steel_blue"], center_bl=pt(tx, 1.65, 0.0), chamfer=0.003
        )

    # 6. Front cantilevered brackets supporting scraper rail frame & screw conveyor (staying strictly z <= 0.82)
    for tx in (-0.86, 0.86):
        add_beveled_box_three(bm, pt(tx, 1.16, 0.74), (0.08, 0.09, 0.16), bevel=0.004, mat_idx=M["steel_blue"])
        p0 = pt(tx, 0.18, 0.70)
        p1 = pt(tx, 1.16, 0.74)
        v = p1 - p0
        add_beveled_box(bm, 0.5 * (p0 + p1), (0.07, 0.08, v.length), bevel=0.004, mat_idx=M["steel_blue"], rot_quat=quat_align_z(v))
    # Lower front horizontal cross-beam at y = 0.72, z = 0.76 tying the screw conveyor saddles cleanly into the main frame!
    add_beveled_box_three(bm, pt(0.0, 0.72, 0.76), (1.80, 0.075, 0.095), bevel=0.004, mat_idx=M["steel_blue"])
    for tx in (-0.40, 0.40):
        add_beveled_box_three(bm, pt(tx, 0.45, 0.73), (0.065, 0.54, 0.075), bevel=0.003, mat_idx=M["steel_blue"])

    # 7. Right-side cantilevered motor base shelf (x = +1.05..+1.34, y = 1.38)
    add_beveled_box_three(bm, pt(1.20, 1.38, 0.0), (0.30, 0.04, 0.36), bevel=0.004, mat_idx=M["steel_blue"])
    for tz in (-0.14, 0.14):
        p0 = pt(1.04, 1.06, tz)
        p1 = pt(1.32, 1.36, tz)
        v = p1 - p0
        add_beveled_box(bm, 0.5 * (p0 + p1), (0.04, 0.04, v.length), bevel=0.003, mat_idx=M["steel_blue"], rot_quat=quat_align_z(v))

    obj = finalize_bmesh_to_object(bm, "DRUM_FRAME_BASE", mats, location_bl=origin_bl)
    set_node_extras(obj, part_id="part-frame-base", unit_id="CORE_DRUM_FILTER", role="core", layer="shell")
    return obj


def build_drum_trough_shell(mats: dict[str, bpy.types.Material], ports_map: dict[str, dict[str, Any]]) -> bpy.types.Object:
    """DRUM_TROUGH_SHELL: U-shaped stainless steel slurry vat (back & bottom up to z=+0.55) + exact process flanges."""
    origin_bl = three_to_bl([0.0, 1.15, 0.0])
    drum_axis_local = three_to_bl([0.0, 1.65, 0.0]) - origin_bl
    bm = bmesh.new()

    def pt(tx: float, ty: float, tz: float) -> Vector:
        return three_to_bl((tx, ty, tz)) - origin_bl

    # U-trough geometry: R_in = 0.86, R_out = 0.89, rim y = 1.52 -> theta_rim = -8.5 deg (back = -171.5 deg)
    # Front split at z = +0.55 -> cos(theta) = 0.55/0.875 => theta = -51.0 deg
    add_hollow_ring_x(
        bm, -0.96, 0.96, 0.860, 0.890, -171.5, -51.0, segs=48,
        mat_outer=M["ss_brushed"], mat_cut=M["flange_satin"], center_bl=drum_axis_local, chamfer=0.003
    )

    # Top rolled back-rim stiffening flange (y = 1.52..1.54, z = -0.92..-0.85)
    add_beveled_box_three(bm, pt(0.0, 1.53, -0.885), (1.96, 0.028, 0.068), bevel=0.003, mat_idx=M["ss_brushed"])
    # Lower front cut-seam bolted flange strip at theta = -51 deg (z = 0.55, y = 0.97)
    add_hollow_ring_x(
        bm, -0.96, 0.96, 0.890, 0.925, -53.5, -51.0, segs=4,
        mat_outer=M["flange_satin"], center_bl=drum_axis_local, chamfer=0.002
    )

    # Exterior circumferential reinforcing ribs (4 heavy stainless bands)
    for tx in (-0.64, -0.22, 0.22, 0.64):
        add_hollow_ring_x(
            bm, tx - 0.018, tx + 0.018, 0.890, 0.916, -170.0, -52.5, segs=36,
            mat_outer=M["flange_satin"], center_bl=drum_axis_local, chamfer=0.002
        )

    # Left & Right End-Walls (trimmed cleanly at z <= +0.55 and y <= 1.52 so front opening is 100% clear!)
    for side in (-1.0, 1.0):
        x0 = 0.960 if side > 0 else -0.980
        x1 = 0.980 if side > 0 else -0.960
        arc_segs = 36
        poly_yz: list[tuple[float, float]] = []
        for i in range(arc_segs + 1):
            ang = math.radians(-171.5 + (-51.0 - (-171.5)) * (i / arc_segs))
            poly_yz.append((1.65 + 0.89 * math.sin(ang), 0.89 * math.cos(ang)))
        poly_yz.append((1.52, 0.55))
        poly_yz.append((1.52, -0.88))

        v_in = [bm.verts.new(pt(x0 if side > 0 else x1, ty, tz)) for ty, tz in poly_yz]
        v_out = [bm.verts.new(pt(x1 if side > 0 else x0, ty, tz)) for ty, tz in poly_yz]
        n_v = len(poly_yz)
        for i in range(n_v):
            j = (i + 1) % n_v
            f = bm.faces.new((v_in[i], v_in[j], v_out[j], v_out[i]))
            f.material_index = M["ss_brushed"]
        f_in = bm.faces.new(list(reversed(v_in)))
        f_in.material_index = M["ss_brushed"]
        f_out = bm.faces.new(v_out)
        f_out.material_index = M["ss_brushed"]

        # Vertical flange lip on endwall along z = +0.55 for front-cover bolting
        add_beveled_box_three(bm, pt(side * 0.97, 1.24, 0.55), (0.045, 0.56, 0.032), bevel=0.003, mat_idx=M["flange_satin"])
        # Top edge rim bar on endwall
        add_beveled_box_three(bm, pt(side * 0.97, 1.53, -0.165), (0.048, 0.026, 1.44), bevel=0.003, mat_idx=M["ss_brushed"])

    # Back-wall slurry feed distribution weir box around P-DRUM-SLURRY-IN ([0.45, 1.25, -0.88])
    add_beveled_box_three(bm, pt(0.45, 1.25, -0.80), (0.36, 0.22, 0.10), bevel=0.006, mat_idx=M["ss_brushed"])

    # Bottom drain sump collector pocket at [0, 0.70..0.76, 0]
    add_chamfered_disc(bm, pt(0.0, 0.755, 0.0), 0.075, 0.045, chamfer=0.004, segs=24, mat_idx=M["ss_brushed"])

    # EXACT PROCESS NOZZLES & BOLTED FLANGES (from ports.json)
    for pid, neck in [
        ("P-DRUM-PRECOAT-IN", 0.055),
        ("P-DRUM-RESIDUAL-OUT", 0.055),
        ("P-DRUM-SLURRY-IN", 0.085),
        ("P-DRUM-DRAIN", 0.065),
    ]:
        p = ports_map[pid]
        add_flanged_nozzle(bm, p["xyz"], p["normal"], p["diameter"], neck, origin_bl, mat_neck=M["ss_brushed"], mat_flange=M["flange_satin"])

    obj = finalize_bmesh_to_object(bm, "DRUM_TROUGH_SHELL", mats, location_bl=origin_bl)
    set_node_extras(obj, part_id="part-trough", unit_id="CORE_DRUM_FILTER", role="core", layer="shell")
    return obj


def build_drum_trough_cut_front(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """DRUM_TROUGH_CUT_FRONT: Removable front curved wall with dual bolted thick sight-glass windows."""
    origin_bl = three_to_bl([0.0, 1.15, 0.0])
    drum_axis_local = three_to_bl([0.0, 1.65, 0.0]) - origin_bl
    bm = bmesh.new()

    def pt(tx: float, ty: float, tz: float) -> Vector:
        return three_to_bl((tx, ty, tz)) - origin_bl

    # Build curved front shell (-51.0 to -8.5 deg) with 2 rectangular sight-glass window cutouts!
    # Left end strip (-0.96..-0.64), center divider (-0.12..+0.12), right end strip (+0.64..+0.96)
    for xa, xb in ((-0.96, -0.64), (-0.12, 0.12), (0.64, 0.96)):
        add_hollow_ring_x(
            bm, xa, xb, 0.860, 0.890, -51.0, -8.5, segs=22,
            mat_outer=M["ss_brushed"], mat_cut=M["flange_satin"], center_bl=drum_axis_local, chamfer=0.002
        )
    # Upper and lower horizontal bands framing the 2 sight windows (-0.64..-0.12 and +0.12..+0.64)
    for xa, xb in ((-0.64, -0.12), (0.12, 0.64)):
        # Lower band (-51 to -40 deg)
        add_hollow_ring_x(
            bm, xa, xb, 0.860, 0.890, -51.0, -40.0, segs=8,
            mat_outer=M["ss_brushed"], center_bl=drum_axis_local, chamfer=0.002
        )
        # Upper band (-18 to -8.5 deg)
        add_hollow_ring_x(
            bm, xa, xb, 0.860, 0.890, -18.0, -8.5, segs=8,
            mat_outer=M["ss_brushed"], center_bl=drum_axis_local, chamfer=0.002
        )
        # Curved borosilicate thick sight glass pane (-40 to -18 deg)
        add_hollow_ring_x(
            bm, xa + 0.006, xb - 0.006, 0.868, 0.884, -40.5, -17.5, segs=14,
            mat_outer=M["glass"], center_bl=drum_axis_local, chamfer=0.0
        )
        # Raised bolted dark-alloy window bezel frame around the sight glass
        add_hollow_ring_x(
            bm, xa - 0.022, xa + 0.012, 0.885, 0.906, -42.5, -15.5, segs=14,
            mat_outer=M["flange_satin"], center_bl=drum_axis_local, chamfer=0.002
        )
        add_hollow_ring_x(
            bm, xb - 0.012, xb + 0.022, 0.885, 0.906, -42.5, -15.5, segs=14,
            mat_outer=M["flange_satin"], center_bl=drum_axis_local, chamfer=0.002
        )
        add_hollow_ring_x(
            bm, xa - 0.022, xb + 0.022, 0.885, 0.906, -42.5, -39.5, segs=4,
            mat_outer=M["flange_satin"], center_bl=drum_axis_local, chamfer=0.002
        )
        add_hollow_ring_x(
            bm, xa - 0.022, xb + 0.022, 0.885, 0.906, -18.5, -15.5, segs=4,
            mat_outer=M["flange_satin"], center_bl=drum_axis_local, chamfer=0.002
        )
        # Bezel hex bolts along top and bottom edge of sight glass
        for bi in range(5):
            bx = xa + (xb - xa) * (bi / 4.0)
            for bth in (-41.0, -17.0):
                ang = math.radians(bth)
                b_pos = drum_axis_local + Vector((bx, -0.909 * math.cos(ang), 0.909 * math.sin(ang)))
                n_out = Vector((0.0, -math.cos(ang), math.sin(ang)))
                add_cylinder(bm, b_pos, 0.007, 0.007, 0.012, segs=6, mat_idx=M["carbide"], axis_quat=quat_align_z(n_out))

    # Top rolled rim lip (y = 1.52..1.54, z = 0.86..0.90)
    add_beveled_box_three(bm, pt(0.0, 1.53, 0.88), (1.92, 0.026, 0.056), bevel=0.003, mat_idx=M["ss_brushed"])
    # Bottom mating flange strip at -51 deg
    add_hollow_ring_x(
        bm, -0.96, 0.96, 0.890, 0.922, -51.0, -48.8, segs=4,
        mat_outer=M["flange_satin"], center_bl=drum_axis_local, chamfer=0.002
    )

    obj = finalize_bmesh_to_object(bm, "DRUM_TROUGH_CUT_FRONT", mats, location_bl=origin_bl)
    set_node_extras(obj, part_id="part-trough", unit_id="CORE_DRUM_FILTER", role="core", layer="shell")
    return obj


def build_drum_agitator_rake(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """DRUM_AGITATOR_RAKE: Concentric oscillating curved rake assembly pivoted strictly at [0, 1.65, 0]."""
    pivot_bl = three_to_bl([0.0, 1.65, 0.0])
    bm = bmesh.new()

    # R_rake = 0.825 m (cleanly centered inside the 70 mm annulus between cake R=0.79 and trough R=0.86)
    r_rake = 0.825

    # Left & Right pivot collars around the main shaft (at x = ±0.925, between drum end ±0.90 and trough ±0.96)
    for side in (-1.0, 1.0):
        px = side * 0.925
        add_hollow_ring_x(
            bm, px - 0.018, px + 0.018, 0.148, 0.198, 0.0, 360.0, segs=32,
            mat_outer=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.003
        )
        # Bronze pivot bushing liner
        add_hollow_ring_x(
            bm, px - 0.020, px + 0.020, 0.144, 0.158, 0.0, 360.0, segs=32,
            mat_outer=M["bronze"], center_bl=Vector((0, 0, 0)), chamfer=0.0015
        )
        # Twin radial swing arms descending cleanly to the rake cradle (-118 deg & -62 deg)
        for ang_deg in (-118.0, -62.0):
            ang = math.radians(ang_deg)
            p_hub = Vector((px, -0.18 * math.cos(ang), 0.18 * math.sin(ang)))
            p_rim = Vector((px, -r_rake * math.cos(ang), r_rake * math.sin(ang)))
            v = p_rim - p_hub
            add_beveled_box(
                bm,
                0.5 * (p_hub + p_rim),
                (0.022, 0.036, v.length),
                bevel=0.003,
                mat_idx=M["ss_polished"],
                rot_quat=quat_radial_x(ang),
            )
        # Curved end arc brace linking the two swing arms at R = 0.825
        add_hollow_ring_x(
            bm, px - 0.014, px + 0.014, r_rake - 0.016, r_rake + 0.016, -124.0, -56.0, segs=20,
            mat_outer=M["ss_polished"], center_bl=Vector((0, 0, 0)), chamfer=0.002
        )

    # 3 Longitudinal rake carrier bars spanning x in [-0.91, +0.91] at R = 0.825
    for ang_deg in (-116.0, -90.0, -64.0):
        ang = math.radians(ang_deg)
        p0 = Vector((-0.915, -r_rake * math.cos(ang), r_rake * math.sin(ang)))
        p1 = Vector((0.915, -r_rake * math.cos(ang), r_rake * math.sin(ang)))
        add_cylinder_between(bm, p0, p1, 0.016, 0.016, segs=16, mat_idx=M["ss_polished"])

    # 15 Anti-settling beveled scraper paddles / comb blades distributed along X across the 3 bars
    for i in range(15):
        tx = -0.82 + i * (1.64 / 14.0)
        for row_idx, ang_deg in enumerate((-116.0, -90.0, -64.0)):
            if (i + row_idx) % 2 != 0:
                continue
            ang = math.radians(ang_deg)
            pos = Vector((tx, -r_rake * math.cos(ang), r_rake * math.sin(ang)))
            q_blade = quat_radial_x(ang) @ Quaternion((0, 0, 1), math.radians(28.0 if (i % 2 == 0) else -28.0))
            add_beveled_box(bm, pos, (0.062, 0.010, 0.036), bevel=0.002, mat_idx=M["bronze"] if row_idx == 1 else M["ss_brushed"], rot_quat=q_blade)

    # Central intermediate arc stiffener ring at x = 0.0
    add_hollow_ring_x(
        bm, -0.012, 0.012, r_rake - 0.014, r_rake + 0.014, -120.0, -60.0, segs=18,
        mat_outer=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.002
    )

    obj = finalize_bmesh_to_object(bm, "DRUM_AGITATOR_RAKE", mats, location_bl=pivot_bl)
    set_node_extras(obj, part_id="part-agitator-rake", unit_id="CORE_DRUM_FILTER", role="core", layer="internals")
    return obj


def build_drum_rotor_skeleton(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    DRUM_ROTOR_SKELETON: HERO CUTAWAY SHOWPIECE!
    - Hollow central main shaft spanning x = -1.04 .. +1.04
    - 16-port manifold collector hub on left end (mating VALVE_HEAD_ROTOR)
    - Ribbed spider end-wheels + intermediate open spoked rings
    - 16 independent trapezoidal vacuum filter sector cells + drainage grid ribs
    - 16 curved gleaming stainless steel internal filtrate suction tubes converging from all 16 sectors into the left manifold!
    """
    pivot_bl = three_to_bl([0.0, 1.65, 0.0])
    bm = bmesh.new()

    x_axis = Vector((1, 0, 0))
    q_x = quat_align_z(x_axis)

    # 1. Central Hollow Main Shaft (R_out = 0.140, R_in = 0.082, spanning x in [-1.04, +1.04])
    add_hollow_ring_x(
        bm, -1.04, 1.04, 0.082, 0.140, 0.0, 360.0, segs=40,
        mat_outer=M["ss_polished"], mat_cut=M["graphite"], center_bl=Vector((0, 0, 0)), chamfer=0.004
    )
    # Stepped bearing journal collars at x = ±1.00 and drive key on right stub
    for sx in (-1.00, 1.00):
        add_hollow_ring_x(
            bm, sx - 0.045, sx + 0.045, 0.138, 0.145, 0.0, 360.0, segs=32,
            mat_outer=M["chrome"], center_bl=Vector((0, 0, 0)), chamfer=0.002
        )

    # 2. Left 16-Port Collector Hub (x = -1.04 .. -0.88, R = 0.285) mating seamlessly with VALVE_HEAD_ROTOR
    add_hollow_ring_x(
        bm, -1.04, -0.88, 0.138, 0.285, 0.0, 360.0, segs=48,
        mat_outer=M["flange_satin"], mat_cut=M["ss_brushed"], center_bl=Vector((0, 0, 0)), chamfer=0.005
    )

    # 3. Structural End Spider Discs (x = -0.89 and x = +0.89) + 2 Intermediate Open Spoked Rings (x = -0.28, +0.28)
    for sx, is_end in ((-0.89, True), (-0.28, False), (0.28, False), (0.89, True)):
        thick = 0.028 if is_end else 0.020
        # Outer rim ring
        add_hollow_ring_x(
            bm, sx - thick * 0.5, sx + thick * 0.5, 0.615, 0.713, 0.0, 360.0, segs=48,
            mat_outer=M["ss_brushed"], center_bl=Vector((0, 0, 0)), chamfer=0.003
        )
        # Inner hub ring
        r_hub_out = 0.295 if (sx < -0.5) else 0.215
        add_hollow_ring_x(
            bm, sx - thick * 0.5, sx + thick * 0.5, 0.138, r_hub_out, 0.0, 360.0, segs=32,
            mat_outer=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.003
        )
        # 8 heavy radial stiffening spokes (between hub and rim, leaving wide open sightlines to the 16 tubes!)
        for sp in range(8):
            ang = math.radians(sp * 45.0 + 11.25)
            p_in = Vector((sx, -r_hub_out * math.cos(ang), r_hub_out * math.sin(ang)))
            p_out = Vector((sx, -0.625 * math.cos(ang), 0.625 * math.sin(ang)))
            v = p_out - p_in
            add_beveled_box(
                bm, 0.5 * (p_in + p_out), (thick * 0.9, 0.038 if is_end else 0.026, v.length),
                bevel=0.003, mat_idx=M["ss_brushed"] if is_end else M["flange_satin"], rot_quat=quat_radial_x(ang)
            )

    # 4. 16 Independent Vacuum Filter Sector Channels + Drainage Grid
    n_sectors = 16
    sector_span = 360.0 / n_sectors  # 22.5 deg
    for k in range(n_sectors):
        theta_div = k * sector_span  # divider rib angle
        theta_mid = theta_div + sector_span * 0.5
        rad_div = math.radians(theta_div)

        # Full-length precision beveled axial division rib (16 ribs strictly aligned to 16 sectors, clean "few & bold" rhythm!)
        r_mid = 0.684
        p_rib = Vector((0.0, -r_mid * math.cos(rad_div), r_mid * math.sin(rad_div)))
        add_beveled_box(
            bm, p_rib, (1.80, 0.022, 0.062), bevel=0.003, mat_idx=M["flange_satin"], rot_quat=quat_radial_x(rad_div)
        )
        # Top cap rail (T-profile lip) on divider rib for filter cloth caulking groove
        p_cap = Vector((0.0, -0.711 * math.cos(rad_div), 0.711 * math.sin(rad_div)))
        add_beveled_box(
            bm, p_cap, (1.80, 0.030, 0.010), bevel=0.002, mat_idx=M["ss_brushed"], rot_quat=quat_radial_x(rad_div)
        )

        # Sector backing floor pan (R = 0.652..0.664):
        # Leave cutaway window cleanly open (no extra thin sub-bars!) so all 16 bold suction tubes dominate the view!
        t_norm = ((theta_mid + 180.0) % 360.0) - 180.0  # in [-180, 180)
        in_cutaway_arc = (-5.0 <= t_norm <= 115.0)
        if in_cutaway_arc:
            add_hollow_ring_x(
                bm, 0.25, 0.895, 0.652, 0.664, theta_div + 1.0, theta_div + sector_span - 1.0, segs=4,
                mat_outer=M["ss_brushed"], mat_cut=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.001
            )
        else:
            add_hollow_ring_x(
                bm, -0.895, 0.895, 0.652, 0.664, theta_div + 1.0, theta_div + sector_span - 1.0, segs=4,
                mat_outer=M["ss_brushed"], center_bl=Vector((0, 0, 0)), chamfer=0.001
            )

    # ONLY 5 bold structural circumferential rings (clean architectural rhythm, zero grid clutter!)
    for gx in (-0.84, -0.42, 0.00, 0.42, 0.84):
        add_hollow_ring_x(
            bm, gx - 0.010, gx + 0.010, 0.692, 0.713, 0.0, 360.0, segs=48,
            mat_outer=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.0025
        )

    # 5. THE 16 BOLD CURVED INTERNAL FILTRATE SUCTION PIPES (1.4x enlarged OD = 46 mm — unmistakable radial bundle!)
    r_manifold = 0.226
    r_pipe = 0.0230
    for k in range(n_sectors):
        theta_mid = (k + 0.5) * sector_span
        rad = math.radians(theta_mid)
        ca, sa = math.cos(rad), math.sin(rad)

        # Slightly stagger axial takeoff points between even/odd sectors for sculptural depth & clearance
        x_sump = 0.14 if (k % 2 == 0) else -0.06
        x_elbow = x_sump - 0.18
        x_bundle_start = -0.48 if (k % 2 == 0) else -0.56

        # Smooth sweeping S-bend spline from sector sump down into the 16-pipe radial bundle into left valve head
        ctrl = [
            (x_sump, 0.648),
            (x_sump, 0.575),
            (x_sump - 0.06, 0.495),
            (x_elbow, 0.405),
            (0.5 * (x_elbow + x_bundle_start), 0.308),
            (x_bundle_start, 0.244),
            (x_bundle_start - 0.10, r_manifold),
            (-0.88, r_manifold),
            (-1.04, r_manifold),
        ]
        pts = [Vector((px, -pr * ca, pr * sa)) for px, pr in ctrl]
        add_swept_tube(bm, pts, r_pipe, segs=14, mat_idx=M["ss_polished"], cap_start=True, cap_end=False)

        # Thicker longitudinal sector drainage collector manifold pipe (x_sump .. +0.78)
        p_sub0 = Vector((x_sump, -0.632 * ca, 0.632 * sa))
        p_sub1 = Vector((0.78, -0.632 * ca, 0.632 * sa))
        add_cylinder_between(bm, p_sub0, p_sub1, 0.0185, 0.0185, segs=12, mat_idx=M["ss_polished"])

        # Warm copper-bronze flared bell-mouth union collar seated on the collector takeoff
        p_union = Vector((x_sump, -0.632 * ca, 0.632 * sa))
        n_rad = Vector((0.0, -ca, sa))
        add_chamfered_disc(bm, p_union, 0.031, 0.026, chamfer=0.004, segs=16, mat_idx=M["copper"], axis_quat=quat_align_z(n_rad))
        # Twin tie bracket anchoring collector pipe solidly into the outer sector ring
        p_tie_out = Vector((x_sump, -0.702 * ca, 0.702 * sa))
        add_cylinder_between(bm, p_union, p_tie_out, 0.011, 0.011, segs=10, mat_idx=M["flange_satin"])

        # Brass hex union nut where each of the 16 tubes locks into the left manifold hub
        p_m_nut = Vector((-0.870, -r_manifold * ca, r_manifold * sa))
        add_cylinder(bm, p_m_nut, 0.029, 0.029, 0.024, segs=6, mat_idx=M["bronze"], axis_quat=q_x)

    # Twin precision copper-bronze pipe-bundle clamping collar rings at x = -0.68 and x = -0.46
    for cx_ring in (-0.68, -0.46):
        add_hollow_ring_x(
            bm, cx_ring - 0.016, cx_ring + 0.016, 0.140, 0.264, 0.0, 360.0, segs=36,
            mat_outer=M["copper"], center_bl=Vector((0, 0, 0)), chamfer=0.003
        )

    obj = finalize_bmesh_to_object(bm, "DRUM_ROTOR_SKELETON", mats, location_bl=pivot_bl)
    set_node_extras(obj, part_id="part-drum-skeleton", unit_id="CORE_DRUM_FILTER", role="core", layer="internals")
    return obj


def build_drum_filter_cloth(mats: dict[str, bpy.types.Material], is_cut: bool) -> bpy.types.Object:
    """DRUM_FILTER_CLOTH_FULL / CUT: Woven support filter cloth with axial caulking strips & helical wire wraps."""
    pivot_bl = three_to_bl([0.0, 1.65, 0.0])
    bm = bmesh.new()
    name = "DRUM_FILTER_CLOTH_CUT" if is_cut else "DRUM_FILTER_CLOTH_FULL"

    if not is_cut:
        add_hollow_ring_x(
            bm, -0.895, 0.895, 0.715, 0.720, 0.0, 360.0, segs=64,
            mat_outer=M["filter_cloth"], mat_cut=M["filter_cloth"], center_bl=Vector((0, 0, 0)), chamfer=0.001
        )
        # 16 axial caulking bars + 18 circumferential stainless helical winding wires
        for k in range(16):
            rad = math.radians(k * 22.5)
            p_bar = Vector((0.0, -0.721 * math.cos(rad), 0.721 * math.sin(rad)))
            add_box(bm, p_bar, (1.78, 0.012, 0.004), mat_idx=M["flange_satin"], rot_quat=quat_radial_x(rad))
        for wi in range(18):
            wx = -0.85 + wi * (1.70 / 17.0)
            add_hollow_ring_x(
                bm, wx - 0.0025, wx + 0.0025, 0.719, 0.7225, 0.0, 360.0, segs=56,
                mat_outer=M["ss_polished"], center_bl=Vector((0, 0, 0)), chamfer=0.0
            )
    else:
        # Left/center cutaway bay: x in [-0.84, +0.25], open theta in [-5, +115] -> solid [+115, +355] (240 deg)
        add_hollow_ring_x(
            bm, -0.84, 0.25, 0.715, 0.721, 115.0, 355.0, segs=44,
            mat_outer=M["filter_cloth"], mat_cut=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.001
        )
        # Right intact terrace (x in [+0.25, +0.895]) + thin left collar (x in [-0.895, -0.84])
        add_hollow_ring_x(
            bm, 0.25, 0.895, 0.715, 0.721, 0.0, 360.0, segs=64,
            mat_outer=M["filter_cloth"], mat_cut=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.001
        )
        add_hollow_ring_x(
            bm, -0.895, -0.84, 0.715, 0.721, 0.0, 360.0, segs=64,
            mat_outer=M["ss_polished"], mat_cut=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.001
        )
        # Wire wraps across intact right terrace & partial arcs across cutaway bay
        for wi in range(18):
            wx = -0.82 + wi * (1.66 / 17.0)
            if wx >= 0.25:
                add_hollow_ring_x(
                    bm, wx - 0.0028, wx + 0.0028, 0.720, 0.7235, 0.0, 360.0, segs=56,
                    mat_outer=M["ss_polished"], center_bl=Vector((0, 0, 0)), chamfer=0.0
                )
            else:
                add_hollow_ring_x(
                    bm, wx - 0.0028, wx + 0.0028, 0.720, 0.7235, 115.0, 355.0, segs=36,
                    mat_outer=M["ss_polished"], center_bl=Vector((0, 0, 0)), chamfer=0.0
                )
        # Axial caulking strips on intact cloth terrace
        for k in range(16):
            rad = math.radians(k * 22.5)
            p_bar = Vector((0.57, -0.722 * math.cos(rad), 0.722 * math.sin(rad)))
            add_box(bm, p_bar, (0.64, 0.012, 0.004), mat_idx=M["flange_satin"], rot_quat=quat_radial_x(rad))
        # Crisp hairline cutaway edge trim along x = +0.25 so the cloth-to-skeleton step pops cleanly!
        add_hollow_ring_x(
            bm, 0.247, 0.253, 0.714, 0.7235, -5.0, 115.0, segs=28,
            mat_outer=M["graphite"], mat_cut=M["graphite"], center_bl=Vector((0, 0, 0)), chamfer=0.0
        )

    # End clamping stainless bands at x = ±0.885
    for ex in (-0.882, 0.882):
        add_hollow_ring_x(
            bm, ex - 0.014, ex + 0.014, 0.719, 0.725, 0.0, 360.0, segs=56,
            mat_outer=M["ss_polished"], center_bl=Vector((0, 0, 0)), chamfer=0.0015
        )

    obj = finalize_bmesh_to_object(bm, name, mats, location_bl=pivot_bl)
    set_node_extras(obj, part_id="part-filter-cloth", unit_id="CORE_DRUM_FILTER", role="core", layer="shell")
    return obj


def build_drum_precoat(mats: dict[str, bpy.types.Material], is_cut: bool) -> bpy.types.Object:
    """DRUM_PRECOAT_FULL / CUT: True 50 mm thick warm golden-amber diatomite precoat layer (R = 0.721..0.770)."""
    pivot_bl = three_to_bl([0.0, 1.65, 0.0])
    bm = bmesh.new()
    name = "DRUM_PRECOAT_CUT" if is_cut else "DRUM_PRECOAT_FULL"

    if not is_cut:
        add_hollow_ring_x(
            bm, -0.892, 0.892, 0.721, 0.770, 0.0, 360.0, segs=64,
            mat_outer=M["precoat"], mat_cut=M["precoat_cut"], center_bl=Vector((0, 0, 0)),
            chamfer=0.005, axial_grooves=24, groove_amp=0.0014
        )
    else:
        # Left/center cutaway bay: x in [-0.84, +0.46], open theta in [-12, +122] (134 deg, wider than cloth!)
        # Leaves solid [+122, +348] with bold 50 mm thick radial cross-section cut faces!
        add_hollow_ring_x(
            bm, -0.84, 0.46, 0.721, 0.770, 122.0, 348.0, segs=44,
            mat_outer=M["precoat"], mat_cut=M["precoat_cut"], center_bl=Vector((0, 0, 0)),
            chamfer=0.004, axial_grooves=16, groove_amp=0.0014
        )
        # Right intact golden terrace (x in [+0.46, +0.892]) — showcases full 50mm thick cross-section face at x = +0.46!
        add_hollow_ring_x(
            bm, 0.46, 0.892, 0.721, 0.770, 0.0, 360.0, segs=64,
            mat_outer=M["precoat"], mat_cut=M["precoat_cut"], center_bl=Vector((0, 0, 0)),
            chamfer=0.004, axial_grooves=8, groove_amp=0.0014
        )
        # Left end rim collar (x in [-0.892, -0.84])
        add_hollow_ring_x(
            bm, -0.892, -0.84, 0.721, 0.770, 122.0, 348.0, segs=44,
            mat_outer=M["precoat"], mat_cut=M["precoat_cut"], center_bl=Vector((0, 0, 0)), chamfer=0.003
        )
        # Crisp 2.5 mm dark hairline border framing the 50 mm thick precoat cut cap at x = +0.46!
        add_hollow_ring_x(
            bm, 0.457, 0.462, 0.7675, 0.7715, -12.0, 122.0, segs=32,
            mat_outer=M["graphite"], mat_cut=M["graphite"], center_bl=Vector((0, 0, 0)), chamfer=0.0
        )
        add_hollow_ring_x(
            bm, 0.457, 0.462, 0.720, 0.7235, -12.0, 122.0, segs=32,
            mat_outer=M["graphite"], mat_cut=M["graphite"], center_bl=Vector((0, 0, 0)), chamfer=0.0
        )

    obj = finalize_bmesh_to_object(bm, name, mats, location_bl=pivot_bl)
    set_node_extras(obj, part_id="part-precoat-layer", unit_id="CORE_DRUM_FILTER", role="core", layer="precoat")
    return obj


def build_drum_cake(mats: dict[str, bpy.types.Material], is_cut: bool) -> bpy.types.Object:
    """
    DRUM_CAKE_FULL / CUT: Elegant matte plum-purple slurry filter cake (R = 0.770..0.790).
    Naturally terminates right at the micro-scraper blade (theta = -2 deg, y=1.62, z=+0.775)
    so fresh golden diatomite is revealed right below the cutting blade!
    """
    pivot_bl = three_to_bl([0.0, 1.65, 0.0])
    bm = bmesh.new()
    name = "DRUM_CAKE_CUT" if is_cut else "DRUM_CAKE_FULL"

    if not is_cut:
        # Cake runs from emerging back trough (-62 deg -> 298 deg) over the top (+90 deg) down to scraper blade (-2 deg)!
        add_hollow_ring_x(
            bm, -0.888, 0.888, 0.770, 0.790, -2.0, 298.0, segs=56,
            mat_outer=M["cake"], mat_cut=M["cake_cut"], center_bl=Vector((0, 0, 0)), chamfer=0.004
        )
    else:
        # Left/center cutaway: open theta in [-2, +130] over x in [-0.84, +0.68], so solid back arc is [+130, +298]
        add_hollow_ring_x(
            bm, -0.888, 0.68, 0.770, 0.790, 130.0, 298.0, segs=36,
            mat_outer=M["cake"], mat_cut=M["cake_cut"], center_bl=Vector((0, 0, 0)), chamfer=0.003
        )
        # Right intact stepped cake terrace (x in [+0.68, +0.888]), still terminating sharply at scraper (-2 deg)!
        add_hollow_ring_x(
            bm, 0.68, 0.888, 0.770, 0.790, -2.0, 298.0, segs=56,
            mat_outer=M["cake"], mat_cut=M["cake_cut"], center_bl=Vector((0, 0, 0)), chamfer=0.003
        )
        # Crisp 2.5 mm dark hairline border framing the 20 mm thick plum cake cut cap at x = +0.68!
        add_hollow_ring_x(
            bm, 0.677, 0.682, 0.788, 0.7915, -2.0, 130.0, segs=32,
            mat_outer=M["graphite"], mat_cut=M["graphite"], center_bl=Vector((0, 0, 0)), chamfer=0.0
        )
        add_hollow_ring_x(
            bm, 0.677, 0.682, 0.769, 0.772, -2.0, 130.0, segs=32,
            mat_outer=M["graphite"], mat_cut=M["graphite"], center_bl=Vector((0, 0, 0)), chamfer=0.0
        )

    obj = finalize_bmesh_to_object(bm, name, mats, location_bl=pivot_bl)
    set_node_extras(obj, part_id="part-filter-cake", unit_id="CORE_DRUM_FILTER", role="core", layer="cake")
    return obj


def build_valve_head_four_piece(
    mats: dict[str, bpy.types.Material], ports_map: dict[str, dict[str, Any]]
) -> list[bpy.types.Object]:
    """
    Precision 4-Piece Rotary Valve Head / Vacuum Distributor Assembly (x in [-1.38, -1.04], y=1.65, z=0):
      1. VALVE_HEAD_ROTOR     (pivot [-1.09, 1.65, 0], rotating 16-port collector disc)
      2. VALVE_HEAD_WEARPLATE (origin [-1.165, 1.65, 0], phosphor-bronze 4-kidney-zone distributor plate)
      3. VALVE_HEAD_STATOR    (origin [-1.25, 1.65, 0], twin-chamber fixed housing + top vacuum flange)
      4. VALVE_HEAD_COVER     (origin [-1.345, 1.65, 0], 4 helical compression springs + tie rods + cap)
    """
    x_axis = Vector((1, 0, 0))
    q_x = quat_align_z(x_axis)
    out_objs: list[bpy.types.Object] = []

    # --- 1. VALVE_HEAD_ROTOR (x in [-1.14, -1.04], pivot [-1.09, 1.65, 0]) ---
    pivot_rotor = three_to_bl([-1.09, 1.65, 0.0])
    bm = bmesh.new()
    # Main stainless rotor body (-0.05 to +0.05 local X)
    add_hollow_ring_x(
        bm, -0.050, 0.050, 0.082, 0.295, 0.0, 360.0, segs=48,
        mat_outer=M["ss_brushed"], mat_cut=M["ss_polished"], center_bl=Vector((0, 0, 0)), chamfer=0.005
    )
    # Central shaft alignment collar
    add_hollow_ring_x(
        bm, -0.054, 0.052, 0.082, 0.142, 0.0, 360.0, segs=32,
        mat_outer=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.002
    )
    # Outer precision bronze-ring wear seal rim on -X mating face
    add_hollow_ring_x(
        bm, -0.052, -0.044, 0.268, 0.292, 0.0, 360.0, segs=48,
        mat_outer=M["ss_polished"], center_bl=Vector((0, 0, 0)), chamfer=0.001
    )
    # 16 Precision circular port bores on pitch circle R = 0.225 (visible on -X face when slid/exploded!)
    r_pc = 0.225
    for k in range(16):
        ang = math.radians((k + 0.5) * 22.5)
        cy = -r_pc * math.cos(ang)
        cz = r_pc * math.sin(ang)
        # Beveled stainless port sleeve + deep dark recessed bore
        add_cylinder(bm, Vector((-0.047, cy, cz)), 0.025, 0.025, 0.012, segs=16, mat_idx=M["ss_polished"], axis_quat=q_x)
        add_cylinder(bm, Vector((-0.050, cy, cz)), 0.019, 0.019, 0.012, segs=16, mat_idx=M["graphite"], axis_quat=q_x)
        # Outer radial index lug ribs on circumference
        cy_o = -0.296 * math.cos(ang)
        cz_o = 0.296 * math.sin(ang)
        add_box(bm, Vector((0.0, cy_o, cz_o)), (0.068, 0.012, 0.014), mat_idx=M["flange_satin"], rot_quat=quat_radial_x(ang))

    obj_rotor = finalize_bmesh_to_object(bm, "VALVE_HEAD_ROTOR", mats, location_bl=pivot_rotor)
    set_node_extras(obj_rotor, part_id="part-valve-head", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    out_objs.append(obj_rotor)

    # --- 2. VALVE_HEAD_WEARPLATE (x in [-1.19, -1.14], origin [-1.165, 1.65, 0]) ---
    # HERO PHOSPHOR-BRONZE 4-ZONE KIDNEY SLOT DISTRIBUTOR PLATE!
    origin_wp = three_to_bl([-1.165, 1.65, 0.0])
    bm = bmesh.new()
    # Solid backing ring + inner hub + outer sealing ring leaving annular zone R=0.175..0.262 for the 4 carved kidney ports!
    # Outer bronze sealing rim (R = 0.262..0.288, full thickness -0.024..+0.024)
    add_hollow_ring_x(
        bm, -0.024, 0.024, 0.262, 0.288, 0.0, 360.0, segs=56,
        mat_outer=M["bronze"], mat_cut=M["bronze"], center_bl=Vector((0, 0, 0)), chamfer=0.003
    )
    # Inner bronze sealing hub (R = 0.088..0.175, full thickness -0.024..+0.024)
    add_hollow_ring_x(
        bm, -0.024, 0.024, 0.088, 0.175, 0.0, 360.0, segs=40,
        mat_outer=M["bronze"], mat_cut=M["bronze"], center_bl=Vector((0, 0, 0)), chamfer=0.003
    )
    # 4 Solid Bronze Sealing Bridges separating the 4 TRUE THROUGH-HOLE kidney slots!
    # Kidney slots open at:
    #   Zone 1 (Vacuum Filtration / Submerged): -158° .. -38°  (120° wide!)
    #   Zone 2 (Vacuum Drying & Wash / Back-Top): +102° .. +186° (84° wide!)
    #   Zone 3 (Front-Top High-Dry / Pre-Scraper): +8° .. +84°   (76° wide!)
    #   Zone 4 (Scraper Hold / Purge Pocket):    -22° .. -4°     (18° wide!)
    # So the 4 solid bronze bridges occupy the exact complements:
    bridges = [
        (-38.0, -22.0),   # Bridge between Filtration & Scraper Hold
        (-4.0, 8.0),      # Bridge at Scraper Dead-Zone (0 deg)
        (84.0, 102.0),    # Bridge between Front-Dry & Wash-Dry
        (186.0, 202.0),   # Bridge between Back-Dry & Submerged Filtration (202 = -158)
    ]
    for a0, a1 in bridges:
        add_hollow_ring_x(
            bm, -0.024, 0.024, 0.172, 0.265, a0, a1, segs=6,
            mat_outer=M["bronze"], mat_cut=M["bronze"], center_bl=Vector((0, 0, 0)), chamfer=0.002
        )
    # Dark carbon-graphite recessed shadow liners slightly inside the kidney slot rims so the 4 zones read unmistakably from any angle!
    slots = [
        (-158.0, -38.0),
        (102.0, 186.0),
        (8.0, 84.0),
        (-22.0, -4.0),
    ]
    for a0, a1 in slots:
        # Thin dark inner chamfer wall lining each kidney slot (leaves real through-hole open in middle!)
        add_hollow_ring_x(
            bm, -0.020, 0.020, 0.175, 0.183, a0 + 1.0, a1 - 1.0, segs=18,
            mat_outer=M["graphite"], mat_cut=M["graphite"], center_bl=Vector((0, 0, 0)), chamfer=0.0
        )
        add_hollow_ring_x(
            bm, -0.020, 0.020, 0.254, 0.262, a0 + 1.0, a1 - 1.0, segs=18,
            mat_outer=M["graphite"], mat_cut=M["graphite"], center_bl=Vector((0, 0, 0)), chamfer=0.0
        )
    # Anti-rotation locating lugs at top & bottom of wearplate
    for tz_dir in (-1.0, 1.0):
        add_beveled_box(bm, Vector((0.0, 0.0, tz_dir * 0.292)), (0.036, 0.048, 0.034), bevel=0.003, mat_idx=M["bronze"])

    obj_wp = finalize_bmesh_to_object(bm, "VALVE_HEAD_WEARPLATE", mats, location_bl=origin_wp)
    set_node_extras(obj_wp, part_id="part-valve-head", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    out_objs.append(obj_wp)

    # --- 3. VALVE_HEAD_STATOR (x in [-1.31, -1.19], origin [-1.25, 1.65, 0], top port [-1.25, 2.02, 0]) ---
    origin_st = three_to_bl([-1.25, 1.65, 0.0])
    bm = bmesh.new()
    # Outer cast stainless cylindrical housing (-0.06 to +0.06 local X, R_in = 0.268, R_out = 0.312)
    add_hollow_ring_x(
        bm, -0.060, 0.060, 0.268, 0.312, 0.0, 360.0, segs=48,
        mat_outer=M["ss_brushed"], mat_cut=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.006
    )
    # Central shaft boss & rear recessed chamber wall (-0.060 to -0.032)
    add_hollow_ring_x(
        bm, -0.060, 0.056, 0.085, 0.165, 0.0, 360.0, segs=36,
        mat_outer=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.004
    )
    # Recessed back plate closing the left face of vacuum chamber (dark interior visible from +X!)
    add_hollow_ring_x(
        bm, -0.058, -0.034, 0.160, 0.272, 0.0, 360.0, segs=44,
        mat_outer=M["graphite"], mat_cut=M["ss_brushed"], center_bl=Vector((0, 0, 0)), chamfer=0.002
    )
    # Internal twin vacuum chamber partition ribs (separating primary filtration chamber & drying chamber)
    for ang_deg in (12.0, 192.0):
        ang = math.radians(ang_deg)
        p_rib = Vector((0.008, -0.218 * math.cos(ang), 0.218 * math.sin(ang)))
        add_beveled_box(
            bm, p_rib, (0.088, 0.022, 0.112), bevel=0.002, mat_idx=M["ss_brushed"],
            rot_quat=quat_radial_x(ang)
        )
    # 8 exterior cast stiffening lugs & perimeter bolt bosses
    for i in range(8):
        ang = math.radians(i * 45.0 + 22.5)
        p_lug = Vector((0.0, -0.315 * math.cos(ang), 0.315 * math.sin(ang)))
        add_beveled_box(
            bm, p_lug, (0.105, 0.026, 0.028), bevel=0.003, mat_idx=M["flange_satin"],
            rot_quat=quat_radial_x(ang)
        )

    # EXACT TOP VACUUM OUTLET NOZZLE & FLANGE: P-DRUM-VAC-OUT = [-1.25, 2.02, 0.0], normal = [0, 1, 0], d = 0.088
    p_vac = ports_map["P-DRUM-VAC-OUT"]
    add_flanged_nozzle(bm, p_vac["xyz"], p_vac["normal"], p_vac["diameter"], 0.115, origin_st, mat_neck=M["ss_brushed"], mat_flange=M["flange_satin"], bolt_count=8)

    # Precision dial vacuum gauge (PI-01) mounted on front-top shoulder of stator (theta = +40 deg)
    ang_g = math.radians(38.0)
    g_base = Vector((0.0, -0.312 * math.cos(ang_g), 0.312 * math.sin(ang_g)))
    g_dir = Vector((0.0, -math.cos(ang_g), math.sin(ang_g)))
    add_cylinder_between(bm, g_base, g_base + g_dir * 0.055, 0.011, 0.011, segs=12, mat_idx=M["bronze"])
    g_face = g_base + g_dir * 0.068
    add_chamfered_disc(bm, g_face, 0.044, 0.024, chamfer=0.003, segs=24, mat_idx=M["ss_polished"], axis_quat=quat_align_z(g_dir))
    add_cylinder(bm, g_face + g_dir * 0.011, 0.036, 0.036, 0.004, segs=24, mat_idx=M["filter_cloth"], axis_quat=quat_align_z(g_dir))
    add_cylinder(bm, g_face + g_dir * 0.013, 0.005, 0.005, 0.004, segs=10, mat_idx=M["accent_red"], axis_quat=quat_align_z(g_dir))

    obj_st = finalize_bmesh_to_object(bm, "VALVE_HEAD_STATOR", mats, location_bl=origin_st)
    set_node_extras(obj_st, part_id="part-valve-head", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    out_objs.append(obj_st)

    # --- 4. VALVE_HEAD_COVER (x in [-1.38, -1.31], origin [-1.345, 1.65, 0]) ---
    # End cover with 4 REAL 3D HELICAL COMPRESSION SPRINGS + tie-rod studs + center preload handwheel!
    origin_cv = three_to_bl([-1.345, 1.65, 0.0])
    bm = bmesh.new()
    # Heavy circular clamping plate (-0.015 .. +0.010 local X)
    add_chamfered_disc(bm, Vector((0.002, 0.0, 0.0)), 0.295, 0.024, chamfer=0.005, segs=48, mat_idx=M["steel_blue"], axis_quat=q_x)
    # Domed central preload hub & hex tension nut
    add_chamfered_disc(bm, Vector((-0.018, 0.0, 0.0)), 0.115, 0.026, chamfer=0.008, segs=32, mat_idx=M["flange_satin"], axis_quat=q_x)
    add_cylinder(bm, Vector((-0.032, 0.0, 0.0)), 0.042, 0.042, 0.022, segs=6, mat_idx=M["bronze"], axis_quat=q_x)
    # 4 Compression Springs + Stainless Guide Tie-Rods at 45, 135, 225, 315 deg (R = 0.215)
    for k in range(4):
        ang = math.radians(k * 90.0 + 45.0)
        sy = -0.215 * math.cos(ang)
        sz = 0.215 * math.sin(ang)
        # Spring seat cup on +X inner face of cover
        add_chamfered_disc(bm, Vector((0.015, sy, sz)), 0.036, 0.010, chamfer=0.002, segs=20, mat_idx=M["flange_satin"], axis_quat=q_x)
        # Tie-rod guide stud extending from outer nut (-0.034) through spring to +0.105
        add_cylinder(bm, Vector((0.036, sy, sz)), 0.010, 0.010, 0.140, segs=12, mat_idx=M["chrome"], axis_quat=q_x)
        # Outer tensioning hex nut & stainless washer on -X face
        add_chamfered_disc(bm, Vector((-0.014, sy, sz)), 0.028, 0.006, chamfer=0.001, segs=18, mat_idx=M["ss_polished"], axis_quat=q_x)
        add_cylinder(bm, Vector((-0.025, sy, sz)), 0.020, 0.020, 0.016, segs=6, mat_idx=M["carbide"], axis_quat=q_x)
        # Prominent 3D coiled helical compression spring on +X side (fully revealed when cover slides open!)
        add_helical_spring(
            bm,
            Vector((0.018, sy, sz)),
            Vector((1, 0, 0)),
            coil_radius=0.026,
            wire_radius=0.0052,
            length=0.082,
            turns=5.5,
            steps_per_turn=14,
            mat_idx=M["copper"],
        )
        # End thrust washer cap at tip of spring
        add_chamfered_disc(bm, Vector((0.102, sy, sz)), 0.034, 0.008, chamfer=0.002, segs=20, mat_idx=M["flange_satin"], axis_quat=q_x)
    # Perimeter decorative hex bolts around cover flange
    add_bolt_circle(bm, Vector((-0.010, 0.0, 0.0)), x_axis, 0.265, 0.008, 0.016, 12, mat_idx=M["carbide"])

    obj_cv = finalize_bmesh_to_object(bm, "VALVE_HEAD_COVER", mats, location_bl=origin_cv)
    set_node_extras(obj_cv, part_id="part-valve-head", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    out_objs.append(obj_cv)

    return out_objs


def build_scraper_assembly(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    SCRAPER_ASSEMBLY: HERO MICRO-FEED AUTOMATIC KNIFE MECHANISM!
    Origin [0.0, 1.48, 1.05], blade tip strictly at y=1.62, z=+0.775!
    Features:
      - Twin mirror-chrome linear guide shafts + flanged ball-bushing blocks
      - Central grooved precision ball screw + bronze ball nut
      - Rear NEMA servo stepper motor + encoder cap + red limit switch
      - Side micrometer graduated adjustment handwheel
      - Heavy machined blade carriage beam + 14 socket clamping bolts
      - Angled deep titanium-gray tungsten carbide scraper blade kissing precoat
      - Sloped stainless cake deflector chute guiding cake down to screw conveyor
    """
    origin_bl = three_to_bl([0.0, 1.48, 1.05])
    bm = bmesh.new()

    def pt(tx: float, ty: float, tz: float) -> Vector:
        return three_to_bl((tx, ty, tz)) - origin_bl

    z_three_axis = Vector((0, -1, 0))  # Three +Z = Blender -Y
    q_z = quat_align_z(z_three_axis)
    q_x = quat_align_z(Vector((1, 0, 0)))

    # 1. Fixed Rear Cross-Rail & Twin Side Guide Support Frames (x = ±0.86, z = 0.84..1.26)
    add_beveled_box_three(bm, pt(0.0, 1.38, 1.24), (1.84, 0.085, 0.065), bevel=0.004, mat_idx=M["steel_blue"])
    for side in (-1.0, 1.0):
        px = side * 0.86
        # Side frame rail housing
        add_beveled_box_three(bm, pt(px, 1.34, 1.04), (0.085, 0.14, 0.44), bevel=0.005, mat_idx=M["steel_blue"])
        # Lower mounting foot pads (y = 1.22)
        add_beveled_box_three(bm, pt(px, 1.22, 0.94), (0.11, 0.04, 0.22), bevel=0.004, mat_idx=M["flange_satin"])
        # End shaft pillow blocks (front z=0.84, rear z=1.24)
        for gz in (0.84, 1.24):
            add_beveled_box_three(bm, pt(px, 1.48, gz), (0.075, 0.095, 0.042), bevel=0.004, mat_idx=M["flange_satin"])
        # Mirror-Chrome Linear Guide Shaft (y = 1.48, z = 0.83..1.25)
        add_cylinder_between(bm, pt(px, 1.48, 0.83), pt(px, 1.48, 1.25), 0.019, 0.019, segs=24, mat_idx=M["chrome"])
        # Sliding Flanged Linear Ball-Bushing Block (riding at z = 0.96)
        add_beveled_box_three(bm, pt(px, 1.48, 0.96), (0.072, 0.086, 0.115), bevel=0.005, mat_idx=M["ss_polished"])
        add_cylinder(bm, pt(px, 1.48, 0.90), 0.032, 0.032, 0.014, segs=20, mat_idx=M["bronze"], axis_quat=q_z)
        add_cylinder(bm, pt(px, 1.48, 1.02), 0.032, 0.032, 0.014, segs=20, mat_idx=M["bronze"], axis_quat=q_z)

    # 2. Central Precision Ball Screw (x = 0, y = 1.46, z = 0.86..1.25)
    add_cylinder_between(bm, pt(0.0, 1.46, 0.86), pt(0.0, 1.46, 1.25), 0.017, 0.017, segs=24, mat_idx=M["chrome"])
    for ti in range(22):
        tz_r = 0.88 + ti * (0.34 / 21.0)
        add_cylinder(bm, pt(0.0, 1.46, tz_r), 0.0205, 0.0205, 0.0055, segs=20, mat_idx=M["ss_polished"], axis_quat=q_z)
    add_chamfered_disc(bm, pt(0.0, 1.46, 0.96), 0.044, 0.078, chamfer=0.004, segs=24, mat_idx=M["bronze"], axis_quat=q_z)
    add_chamfered_disc(bm, pt(0.0, 1.46, 0.92), 0.056, 0.016, chamfer=0.002, segs=24, mat_idx=M["flange_satin"], axis_quat=q_z)
    add_beveled_box_three(bm, pt(0.0, 1.46, 1.22), (0.11, 0.11, 0.045), bevel=0.004, mat_idx=M["flange_satin"])

    # 3. Servo Stepper Motor + Encoder Tail Cap (x = 0, y = 1.46, z = 1.25..1.34)
    add_beveled_box_three(bm, pt(0.0, 1.46, 1.29), (0.115, 0.115, 0.082), bevel=0.005, mat_idx=M["motor_navy"])
    add_chamfered_disc(bm, pt(0.0, 1.46, 1.332), 0.042, 0.018, chamfer=0.003, segs=24, mat_idx=M["carbide"], axis_quat=q_z)
    add_cylinder(bm, pt(0.068, 1.46, 1.29), 0.012, 0.012, 0.026, segs=12, mat_idx=M["accent_red"], axis_quat=q_x)
    add_beveled_box_three(bm, pt(-0.14, 1.50, 1.20), (0.042, 0.036, 0.032), bevel=0.003, mat_idx=M["accent_red"])

    # 4. Side Micrometer Graduated Adjustment Handwheel (x = +0.91, y = 1.48, z = 1.16)
    add_cylinder_between(bm, pt(0.86, 1.48, 1.16), pt(0.92, 1.48, 1.16), 0.012, 0.012, segs=16, mat_idx=M["chrome"])
    add_chamfered_disc(bm, pt(0.925, 1.48, 1.16), 0.058, 0.018, chamfer=0.003, segs=28, mat_idx=M["ss_polished"], axis_quat=q_x)
    add_chamfered_disc(bm, pt(0.912, 1.48, 1.16), 0.036, 0.024, chamfer=0.002, segs=24, mat_idx=M["bronze"], axis_quat=q_x)
    add_cylinder(bm, pt(0.938, 1.522, 1.16), 0.008, 0.008, 0.028, segs=12, mat_idx=M["carbide"], axis_quat=q_x)

    # 5. Slimmed Precision Machined Blade Carriage Beam (~30% thinner cross-section, darker satin finish so blade & ball screw shine!)
    add_beveled_box_three(bm, pt(0.0, 1.525, 0.935), (1.80, 0.052, 0.078), bevel=0.004, mat_idx=M["flange_satin"])
    # Row of 16 gleaming M12 stainless hex bolts + washers along TOP of carriage beam
    for bi in range(16):
        bx = -0.82 + bi * (1.64 / 15.0)
        add_chamfered_disc(bm, pt(bx, 1.553, 0.945), 0.013, 0.004, chamfer=0.001, segs=16, mat_idx=M["ss_polished"])
        add_cylinder(bm, pt(bx, 1.561, 0.945), 0.0095, 0.0095, 0.012, segs=6, mat_idx=M["chrome"])
    # Twin prominent side reinforcing gusset ribs at both ends + 3 sleek intermediate gussets
    for side in (-1.0, 1.0):
        add_beveled_box_three(bm, pt(side * 0.88, 1.515, 0.925), (0.018, 0.092, 0.125), bevel=0.0025, mat_idx=M["steel_blue"])
    for gx in (-0.52, 0.0, 0.52):
        add_beveled_box_three(bm, pt(gx, 1.482, 0.935), (0.018, 0.052, 0.072), bevel=0.002, mat_idx=M["flange_satin"])

    # 6. Sculpted Sloped Wedge Knife Body + High-Contrast Tungsten-Carbide Cutting Edge Band + Mirror Bevel!
    # Blade projects cleanly forward-upward from carriage (y=1.552, z=0.905) to razor tip (y=1.622, z=0.775)
    p_blade_rear = pt(0.0, 1.552, 0.905)
    p_blade_tip = pt(0.0, 1.622, 0.775)
    v_blade = p_blade_tip - p_blade_rear
    blade_len = v_blade.length
    blade_dir = v_blade.normalized()
    blade_angle_x = math.atan2(v_blade.z, v_blade.y)
    rot_blade = Euler((blade_angle_x, 0.0, 0.0), "XYZ")
    n_blade_up = rot_blade.to_matrix() @ Vector((0.0, 0.0, 1.0))

    # Tapered wedge knife holder body (rear 65% of blade depth, sloped machined steel)
    p_body_mid = p_blade_rear + blade_dir * (blade_len * 0.36)
    add_beveled_box(
        bm, p_body_mid, (1.78, blade_len * 0.72, 0.018),
        bevel=0.0025, mat_idx=M["ss_brushed"], rot_euler=rot_blade
    )
    # Dedicated dark tungsten-carbide replaceable cutting insert strip (front 38% of blade!)
    p_carbide_mid = p_blade_tip - blade_dir * (blade_len * 0.19)
    add_beveled_box(
        bm, p_carbide_mid, (1.784, blade_len * 0.38, 0.013),
        bevel=0.002, mat_idx=M["carbide"], rot_euler=rot_blade
    )
    # Gleaming high-specular beveled razor cutting edge strip right along the front tip (unmistakable visual highlight!)
    p_edge = p_blade_tip - blade_dir * 0.007 + n_blade_up * 0.002
    add_beveled_box(
        bm, p_edge, (1.786, 0.016, 0.0065),
        bevel=0.0018, mat_idx=M["chrome"], rot_euler=rot_blade
    )
    # Thin bronze/copper precision shim line + upper blade clamping bar + 14 M12 socket bolts
    p_shim = p_blade_rear + blade_dir * (blade_len * 0.56) + n_blade_up * 0.011
    add_box(bm, p_shim, (1.782, 0.014, 0.004), mat_idx=M["bronze"], rot_euler=rot_blade)
    p_clamp = p_blade_rear + blade_dir * (blade_len * 0.32) + n_blade_up * 0.016
    add_beveled_box(bm, p_clamp, (1.78, 0.044, 0.015), bevel=0.0025, mat_idx=M["carbide"], rot_euler=rot_blade)
    for bi in range(14):
        bx = -0.82 + bi * (1.64 / 13.0)
        b_pos = p_clamp + Vector((bx, 0.0, 0.0)) + n_blade_up * 0.012
        add_cylinder(bm, b_pos, 0.008, 0.008, 0.014, segs=6, mat_idx=M["chrome"], axis_quat=rot_blade.to_quaternion())

    # 7. Sloped Stainless Cake Deflector Chute Apron (guiding scraped cake into screw conveyor at y=1.02, z=0.96)
    p_chute_top = pt(0.0, 1.54, 0.81)
    p_chute_bot = pt(0.0, 1.24, 0.90)
    v_chute = p_chute_bot - p_chute_top
    chute_ang = math.atan2(v_chute.z, v_chute.y)
    add_beveled_box(
        bm, 0.5 * (p_chute_top + p_chute_bot), (1.76, v_chute.length, 0.010),
        bevel=0.002, mat_idx=M["ss_polished"], rot_euler=Euler((chute_ang, 0.0, 0.0), "XYZ")
    )
    for side in (-1.0, 1.0):
        add_beveled_box_three(bm, pt(side * 0.88, 1.39, 0.855), (0.012, 0.28, 0.10), bevel=0.002, mat_idx=M["ss_brushed"])

    obj = finalize_bmesh_to_object(bm, "SCRAPER_ASSEMBLY", mats, location_bl=origin_bl)
    set_node_extras(obj, part_id="part-scraper", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    return obj


def build_screw_conveyor_set(mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """
    3-Piece Filter Cake Screw Conveyor (axis y = 1.02, z = +0.96):
      1. SCREW_CONVEYOR_SHELL     (U-trough, end plates, discharge chute, right gearmotor)
      2. SCREW_CONVEYOR_CUT_COVER (Removable framed polycarbonate inspection top cover)
      3. SCREW_CONVEYOR_AUGER     (Pivot [0, 1.02, 0.96], continuous 3D helical screw blade!)
    """
    pivot_bl = three_to_bl([0.0, 1.02, 0.96])
    q_x = quat_align_z(Vector((1, 0, 0)))
    objs: list[bpy.types.Object] = []

    # --- 1. SCREW_CONVEYOR_SHELL ---
    bm = bmesh.new()
    # Semicircular U-trough bottom (-180..0 deg around X -> bottom half)
    add_hollow_ring_x(
        bm, -0.96, 0.96, 0.140, 0.152, -180.0, 0.0, segs=28,
        mat_outer=M["ss_brushed"], mat_cut=M["flange_satin"], center_bl=Vector((0, 0, 0)), chamfer=0.002
    )
    # Straight upper vertical walls rising from z_bl=0.0 to +0.085 (Three y=1.02..1.105)
    for y_bl in (-0.146, 0.146):
        add_beveled_box(bm, Vector((0.0, y_bl, 0.044)), (1.92, 0.012, 0.088), bevel=0.002, mat_idx=M["ss_brushed"])
        # Outward top bolting flange lips
        sign_y = -1.0 if y_bl < 0 else 1.0
        add_beveled_box(bm, Vector((0.0, y_bl + sign_y * 0.018, 0.088)), (1.94, 0.036, 0.014), bevel=0.002, mat_idx=M["flange_satin"])
    # Left & Right End Plates with heavy bolted pillow bearing seats & bronze shaft bushings
    for sx in (-0.965, 0.965):
        side_s = 1.0 if sx > 0 else -1.0
        add_beveled_box(bm, Vector((sx, 0.0, -0.028)), (0.018, 0.312, 0.246), bevel=0.003, mat_idx=M["ss_brushed"])
        # Cast flanged bearing housing block bolted outside end plate
        add_beveled_box(bm, Vector((sx + side_s * 0.022, 0.0, 0.0)), (0.032, 0.138, 0.138), bevel=0.004, mat_idx=M["steel_blue"])
        add_chamfered_disc(bm, Vector((sx + side_s * 0.036, 0.0, 0.0)), 0.058, 0.022, chamfer=0.003, segs=24, mat_idx=M["flange_satin"], axis_quat=q_x)
        add_chamfered_disc(bm, Vector((sx + side_s * 0.044, 0.0, 0.0)), 0.044, 0.012, chamfer=0.002, segs=24, mat_idx=M["bronze"], axis_quat=q_x)
        add_bolt_circle(bm, Vector((sx + side_s * 0.038, 0.0, 0.0)), Vector((1, 0, 0)), 0.056, 0.0055, 0.018, 4, mat_idx=M["carbide"], phase_rad=math.pi / 4.0)
    # Left-end Bottom Cake Discharge Chute (x = -0.80, Three y = 0.56..0.88 -> local z_bl = -0.46..-0.14)
    add_beveled_box(bm, Vector((-0.80, 0.0, -0.30)), (0.22, 0.20, 0.32), bevel=0.004, mat_idx=M["ss_brushed"])
    add_beveled_box(bm, Vector((-0.80, 0.0, -0.458)), (0.26, 0.24, 0.018), bevel=0.003, mat_idx=M["flange_satin"])
    add_box(bm, Vector((-0.80, 0.0, -0.465)), (0.18, 0.16, 0.006), mat_idx=M["graphite"])
    # Support saddle brackets tying screw conveyor cleanly backward into DRUM_FRAME_BASE front cross-beam (y=0.72, z=0.76 -> local y_bl=+0.20, z_bl=-0.30)
    for sx in (-0.40, 0.40, 0.85):
        add_beveled_box(bm, Vector((sx, 0.0, -0.22)), (0.045, 0.20, 0.14), bevel=0.003, mat_idx=M["steel_blue"])
        add_beveled_box(bm, Vector((sx, 0.10, -0.295)), (0.058, 0.24, 0.048), bevel=0.003, mat_idx=M["steel_blue"])
    # Right-end Helical Gearmotor (x = +0.98 .. +1.20)
    add_chamfered_disc(bm, Vector((1.02, 0.0, 0.0)), 0.088, 0.075, chamfer=0.005, segs=24, mat_idx=M["steel_blue"], axis_quat=q_x)
    add_finned_motor(bm, Vector((1.125, 0.0, 0.0)), Vector((1, 0, 0)), radius=0.076, length=0.145, mat_body=M["motor_navy"], mat_accent=M["flange_satin"], fin_count=10, add_jbox=True)

    obj_shell = finalize_bmesh_to_object(bm, "SCREW_CONVEYOR_SHELL", mats, location_bl=pivot_bl)
    set_node_extras(obj_shell, part_id="part-screw-conveyor", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    objs.append(obj_shell)

    # --- 2. SCREW_CONVEYOR_CUT_COVER ---
    bm = bmesh.new()
    # Perimeter stainless frame sitting on top flange (local z_bl = 0.095..0.115)
    for y_bl in (-0.148, 0.148):
        add_beveled_box(bm, Vector((0.0, y_bl, 0.105)), (1.90, 0.024, 0.022), bevel=0.002, mat_idx=M["flange_satin"])
    for sx in (-0.94, -0.32, 0.32, 0.94):
        add_beveled_box(bm, Vector((sx, 0.0, 0.108)), (0.026, 0.31, 0.024), bevel=0.002, mat_idx=M["flange_satin"])
    # High-clarity polycarbonate transparent viewing top panels
    add_box(bm, Vector((0.0, 0.0, 0.110)), (1.86, 0.275, 0.008), mat_idx=M["glass"])
    # Twin stainless lift handles on top of cover
    for hx in (-0.62, 0.62):
        add_cylinder_between(bm, Vector((hx - 0.06, 0.0, 0.148)), Vector((hx + 0.06, 0.0, 0.148)), 0.008, 0.008, segs=10, mat_idx=M["ss_polished"])
        for dx in (-0.06, 0.06):
            add_cylinder_between(bm, Vector((hx + dx, 0.0, 0.112)), Vector((hx + dx, 0.0, 0.148)), 0.007, 0.007, segs=10, mat_idx=M["ss_polished"])

    obj_cov = finalize_bmesh_to_object(bm, "SCREW_CONVEYOR_CUT_COVER", mats, location_bl=pivot_bl)
    set_node_extras(obj_cov, part_id="part-screw-conveyor", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    objs.append(obj_cov)

    # --- 3. SCREW_CONVEYOR_AUGER (Pivot [0, 1.02, 0.96], rotates around local X!) ---
    # True continuous solid beveled helicoid (pitch = 0.18 m, 6 mm thick, rounded/beveled bright outer edge,
    # radially subdivided for artifact-free spiral shading) welded onto a bold contrasting solid center pipe + end journals!
    bm = bmesh.new()
    # Solid contrasting satin-steel center pipe (R = 0.044 m, unmistakably readable against flighting!)
    add_cylinder(bm, Vector((0.0, 0.0, 0.0)), 0.044, 0.044, 1.88, segs=32, mat_idx=M["flange_satin"], axis_quat=q_x)
    # End machined chrome shaft journals & bronze collar rings seating into end bearings (x = ±0.92..±0.97)
    for sx in (-0.935, 0.935):
        add_cylinder(bm, Vector((sx, 0.0, 0.0)), 0.028, 0.028, 0.095, segs=24, mat_idx=M["chrome"], axis_quat=q_x)
        add_chamfered_disc(bm, Vector((sx * 0.94, 0.0, 0.0)), 0.052, 0.018, chamfer=0.003, segs=24, mat_idx=M["bronze"], axis_quat=q_x)

    # Continuous true helicoid flighting: pitch = 0.18 m across x in [-0.86, +0.86] (length 1.72 m => 9.556 turns)
    x_start, x_end = -0.86, 0.86
    pitch = 0.18
    turns = (x_end - x_start) / pitch
    steps_per_turn = 32
    total_steps = int(round(turns * steps_per_turn))
    r_in = 0.042
    r_mid1 = 0.072
    r_mid2 = 0.102
    r_bevel = 0.123
    r_out = 0.127
    ht = 0.0032   # 6.4 mm thick helicoid blade
    ht_tip = 0.0014  # rounded/chamfered 2.8 mm outer rim crest

    # 10-point cross-section profile (r, dx) wrapping cleanly around the blade with 3 radial strips + chamfered outer edge!
    # Going clockwise around cross-section:
    #   0: (r_in, -ht) -> 1: (r_mid1, -ht) -> 2: (r_mid2, -ht) -> 3: (r_bevel, -ht)
    #   -> 4: (r_out, -ht_tip) -> 5: (r_out, +ht_tip)
    #   -> 6: (r_bevel, +ht) -> 7: (r_mid2, +ht) -> 8: (r_mid1, +ht) -> 9: (r_in, +ht)
    profile = [
        (r_in, -ht),
        (r_mid1, -ht),
        (r_mid2, -ht),
        (r_bevel, -ht),
        (r_out, -ht_tip),
        (r_out, ht_tip),
        (r_bevel, ht),
        (r_mid2, ht),
        (r_mid1, ht),
        (r_in, ht),
    ]
    n_p = len(profile)
    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(total_steps + 1):
        t = i / total_steps
        x_c = x_start + (x_end - x_start) * t
        ang = 2.0 * math.pi * turns * t
        ca, sa = math.cos(ang), math.sin(ang)
        ring = [bm.verts.new((x_c + dx, -r * ca, r * sa)) for r, dx in profile]
        rings.append(ring)

    for i in range(total_steps):
        a = rings[i]
        b = rings[i + 1]
        for p in range(n_p):
            pn = (p + 1) % n_p
            f = bm.faces.new((a[p], a[pn], b[pn], b[p]))
            # Outer beveled rim (segments 3, 4, 5) gets mirror-chrome highlight so the continuous helix sparkles!
            if p in (3, 4, 5):
                f.material_index = M["chrome"]
            else:
                f.material_index = M["ss_brushed"]

    # Cap the start and end faces of the helicoid ribbon
    f_start = bm.faces.new(list(reversed(rings[0])))
    f_start.material_index = M["flange_satin"]
    f_end = bm.faces.new(list(rings[-1]))
    f_end.material_index = M["flange_satin"]

    obj_aug = finalize_bmesh_to_object(bm, "SCREW_CONVEYOR_AUGER", mats, location_bl=pivot_bl, sharp_angle_deg=42.0)
    set_node_extras(obj_aug, part_id="part-screw-conveyor", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    objs.append(obj_aug)

    return objs


def build_wash_spray_header(
    mats: dict[str, bpy.types.Material], ports_map: dict[str, dict[str, Any]]
) -> bpy.types.Object:
    """WASH_SPRAY_HEADER: Back-top stainless CIP spray manifold + 6 brass fan-jet nozzles + exact inlet flange."""
    origin_bl = three_to_bl([0.0, 2.48, -0.58])
    drum_axis_local = three_to_bl([0.0, 1.65, 0.0]) - origin_bl
    bm = bmesh.new()
    q_x = quat_align_z(Vector((1, 0, 0)))

    # Main stainless header pipe (x = -0.88 .. +0.88)
    add_cylinder(bm, Vector((0.0, 0.0, 0.0)), 0.024, 0.024, 1.76, segs=24, mat_idx=M["ss_polished"], axis_quat=q_x)
    # Left blind cap flange
    add_chamfered_disc(bm, Vector((-0.89, 0.0, 0.0)), 0.044, 0.018, chamfer=0.003, segs=20, mat_idx=M["flange_satin"], axis_quat=q_x)
    add_bolt_circle(bm, Vector((-0.89, 0.0, 0.0)), Vector((1, 0, 0)), 0.032, 0.0045, 0.024, 4, mat_idx=M["carbide"])

    # Exact right inlet flange: P-DRUM-WASH-IN = [0.92, 2.48, -0.58], normal = [+1, 0, 0], d = 0.045
    p_w = ports_map["P-DRUM-WASH-IN"]
    add_flanged_nozzle(bm, p_w["xyz"], p_w["normal"], p_w["diameter"], 0.045, origin_bl, mat_neck=M["ss_polished"], mat_flange=M["flange_satin"], bolt_count=4)

    # 6 Precision Fan-Jet Spray Nozzles aimed directly at the drum axis!
    spray_dir = drum_axis_local.normalized()
    q_spray = quat_align_z(spray_dir)
    for i in range(6):
        nx = -0.72 + i * (1.44 / 5.0)
        # Welded boss collar on header
        add_cylinder(bm, Vector((nx, 0.0, 0.0)) + spray_dir * 0.026, 0.016, 0.016, 0.022, segs=12, mat_idx=M["ss_brushed"], axis_quat=q_spray)
        # Hex brass spray nozzle body
        add_cylinder(bm, Vector((nx, 0.0, 0.0)) + spray_dir * 0.048, 0.013, 0.011, 0.024, segs=6, mat_idx=M["bronze"], axis_quat=q_spray)
        # Flat-fan nozzle tip
        add_cylinder(bm, Vector((nx, 0.0, 0.0)) + spray_dir * 0.068, 0.008, 0.013, 0.018, segs=12, mat_idx=M["copper"], axis_quat=q_spray)

    # Twin U-bolt support clamp brackets & descending stanchion lugs at x = ±0.84
    for bx in (-0.84, 0.84):
        add_chamfered_disc(bm, Vector((bx, 0.0, 0.0)), 0.036, 0.024, chamfer=0.002, segs=20, mat_idx=M["steel_blue"], axis_quat=q_x)
        add_beveled_box(bm, Vector((bx, 0.055, -0.04)), (0.028, 0.09, 0.12), bevel=0.003, mat_idx=M["steel_blue"])

    obj = finalize_bmesh_to_object(bm, "WASH_SPRAY_HEADER", mats, location_bl=origin_bl)
    set_node_extras(obj, part_id="part-wash-header", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    return obj


def build_drum_drive_motor(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """DRUM_DRIVE_MOTOR: Right-end coupling guard, heavy worm-gear reducer, and finned VFD drive motor."""
    origin_bl = three_to_bl([1.26, 1.65, 0.0])
    bm = bmesh.new()
    q_x = quat_align_z(Vector((1, 0, 0)))

    # Coupling + cylindrical safety guard (x = 1.04..1.12 -> local -0.22..-0.14)
    add_chamfered_disc(bm, Vector((-0.18, 0.0, 0.0)), 0.125, 0.082, chamfer=0.005, segs=32, mat_idx=M["flange_satin"], axis_quat=q_x)
    add_bolt_circle(bm, Vector((-0.14, 0.0, 0.0)), Vector((1, 0, 0)), 0.102, 0.007, 0.016, 8, mat_idx=M["carbide"])

    # Heavy Worm-Gear Reduction Box (local x = -0.14 .. +0.02)
    add_beveled_box(bm, Vector((-0.06, 0.0, -0.02)), (0.165, 0.30, 0.34), bevel=0.012, mat_idx=M["steel_blue"])
    # Side bolted inspection cover + brass oil-level sight plug
    add_chamfered_disc(bm, Vector((-0.06, -0.155, 0.0)), 0.095, 0.016, chamfer=0.003, segs=24, mat_idx=M["flange_satin"], axis_quat=quat_align_z(Vector((0, -1, 0))))
    add_cylinder(bm, Vector((-0.06, -0.166, -0.04)), 0.016, 0.016, 0.014, segs=16, mat_idx=M["bronze"], axis_quat=quat_align_z(Vector((0, -1, 0))))
    # Top lifting eyebolt on gearbox
    add_chamfered_disc(bm, Vector((-0.06, 0.0, 0.175)), 0.030, 0.024, chamfer=0.004, segs=16, mat_idx=M["ss_polished"])
    # Mounting foot flanges sitting on frame shelf
    add_beveled_box(bm, Vector((-0.06, 0.0, -0.215)), (0.19, 0.34, 0.045), bevel=0.004, mat_idx=M["flange_satin"])

    # Finned VFD Electric Motor (local x = +0.02 .. +0.22)
    add_finned_motor(bm, Vector((0.12, 0.0, 0.0)), Vector((1, 0, 0)), radius=0.145, length=0.20, mat_body=M["motor_navy"], mat_accent=M["flange_satin"], fin_count=16, add_jbox=True)

    obj = finalize_bmesh_to_object(bm, "DRUM_DRIVE_MOTOR", mats, location_bl=origin_bl)
    set_node_extras(obj, part_id="part-drive-motor", unit_id="CORE_DRUM_FILTER", role="core", layer="mechanical")
    return obj


# =============================================================================
# 5. SECONDARY: VACUUM & GAS-LIQUID SEPARATION UNIT (7 Nodes)
# =============================================================================

def build_separator_set(
    mats: dict[str, bpy.types.Material], ports_map: dict[str, dict[str, Any]]
) -> list[bpy.types.Object]:
    """
    3-Piece Vertical Gas-Liquid Separator (center x=-2.15, z=-0.15, R=0.34):
      1. SEP_TANK_BODY      (Elliptical heads, 240 deg back shell, legs, exact ports)
      2. SEP_TANK_CUT_SHELL (Removable front 120 deg cutaway shell panel with porthole)
      3. SEP_INTERNALS      (Tangential cyclone guide, dual chevron demister, wire-mesh pad)
    """
    origin_bl = three_to_bl([-2.15, 1.40, -0.15])
    objs: list[bpy.types.Object] = []

    # In local Blender coords relative to y_three=1.40: z_bl = y_three - 1.40
    # Shell straight section: y_three = 0.80..2.00 -> z_bl = -0.60..+0.60
    # Bottom elliptical head: z_bl = -0.60 down to -0.78 (y_three = 0.62)
    # Top elliptical head:    z_bl = +0.60 up to +0.78 (y_three = 2.18)

    # --- 1. SEP_TANK_BODY ---
    bm = bmesh.new()
    # 240 deg cylindrical wall (open front 120 deg around Blender -Y => deg -150..-30 open! Solid: -30..+210 deg)
    add_arc_shell_z(bm, 0.326, 0.340, -0.60, 0.60, -30.0, 210.0, segs=40, mat_idx=M["ss_brushed"], chamfer=0.003)
    # Subtle darker satin inner liner so the cutaway chamber cavity reads with rich architectural depth!
    add_arc_shell_z(bm, 0.322, 0.326, -0.58, 0.58, -28.0, 208.0, segs=36, mat_idx=M["flange_satin"], chamfer=0.0)
    # Full-circle girth rings at top/bottom of cutaway window for crisp structural continuity
    add_arc_shell_z(bm, 0.326, 0.348, -0.62, -0.57, 0.0, 360.0, segs=48, mat_idx=M["flange_satin"], chamfer=0.002)
    add_arc_shell_z(bm, 0.326, 0.348, 0.57, 0.62, 0.0, 360.0, segs=48, mat_idx=M["flange_satin"], chamfer=0.002)
    # Bottom & Top 2:1 Elliptical Dished Heads
    add_elliptical_head_z(bm, 0.340, 0.02, 0.16, -0.60, is_bottom=True, segs=48, rings=10, mat_idx=M["ss_brushed"])
    add_elliptical_head_z(bm, 0.340, 0.02, 0.16, 0.60, is_bottom=False, segs=48, rings=10, mat_idx=M["ss_brushed"])

    # 3 Sturdy Tubular Support Legs down to floor (y_three = 0.0 -> z_bl = -1.40), oriented at 90, 210, 330 deg so front cutaway is unobstructed!
    for k in range(3):
        ang = math.radians(k * 120.0 + 90.0)
        lx, ly = 0.30 * math.cos(ang), 0.30 * math.sin(ang)
        add_cylinder_between(bm, Vector((lx, ly, -1.38)), Vector((lx, ly, -0.56)), 0.030, 0.030, segs=16, mat_idx=M["steel_blue"])
        add_chamfered_disc(bm, Vector((lx, ly, -1.39)), 0.064, 0.022, chamfer=0.003, segs=18, mat_idx=M["flange_satin"])
        add_beveled_box(bm, Vector((lx * 0.96, ly * 0.96, -0.58)), (0.08, 0.08, 0.12), bevel=0.003, mat_idx=M["flange_satin"])

    # Side glass level gauge column on left (-X) side
    add_cylinder_between(bm, Vector((-0.365, 0.0, -0.45)), Vector((-0.365, 0.0, 0.25)), 0.014, 0.014, segs=14, mat_idx=M["glass"])
    for gz in (-0.45, 0.25):
        add_cylinder_between(bm, Vector((-0.33, 0.0, gz)), Vector((-0.375, 0.0, gz)), 0.013, 0.013, segs=12, mat_idx=M["flange_satin"])

    # EXACT PROCESS NOZZLES & FLANGES
    for pid, neck in [
        ("P-SEP-IN", 0.075),
        ("P-SEP-GAS-OUT", 0.115),
        ("P-SEP-LIQ-OUT", 0.075),
    ]:
        p = ports_map[pid]
        add_flanged_nozzle(bm, p["xyz"], p["normal"], p["diameter"], neck, origin_bl, mat_neck=M["ss_brushed"], mat_flange=M["flange_satin"], bolt_count=6)

    obj_body = finalize_bmesh_to_object(bm, "SEP_TANK_BODY", mats, location_bl=origin_bl)
    set_node_extras(obj_body, part_id="part-separator", unit_id="VACUUM_SEPARATION_UNIT", role="secondary", layer="shell")
    objs.append(obj_body)

    # --- 2. SEP_TANK_CUT_SHELL (Removable front 120 deg panel: deg -150..-30) ---
    bm = bmesh.new()
    add_arc_shell_z(bm, 0.326, 0.340, -0.57, 0.57, -150.0, -30.0, segs=24, mat_idx=M["ss_brushed"], chamfer=0.002)
    # Circular front sight-glass porthole at y_three = 1.48 (z_bl = +0.08, Blender -Y = -0.34)
    q_front = quat_align_z(Vector((0, -1, 0)))
    add_chamfered_disc(bm, Vector((0.0, -0.342, 0.08)), 0.092, 0.022, chamfer=0.003, segs=24, mat_idx=M["flange_satin"], axis_quat=q_front)
    add_cylinder(bm, Vector((0.0, -0.348, 0.08)), 0.068, 0.068, 0.012, segs=24, mat_idx=M["glass"], axis_quat=q_front)
    add_bolt_circle(bm, Vector((0.0, -0.352, 0.08)), Vector((0, -1, 0)), 0.080, 0.0055, 0.012, 8, mat_idx=M["carbide"])

    obj_cut = finalize_bmesh_to_object(bm, "SEP_TANK_CUT_SHELL", mats, location_bl=origin_bl)
    set_node_extras(obj_cut, part_id="part-separator", unit_id="VACUUM_SEPARATION_UNIT", role="secondary", layer="shell")
    objs.append(obj_cut)

    # --- 3. SEP_INTERNALS (Tangential guide, twin chevron demister baffles, wire-mesh pad) ---
    bm = bmesh.new()
    # 1. Curved tangential cyclone inlet guide vane (y_three = 1.44..1.68 -> z_bl = +0.04..+0.28)
    add_arc_shell_z(bm, 0.245, 0.258, 0.04, 0.28, -25.0, 155.0, segs=24, mat_idx=M["ss_polished"], chamfer=0.0015)
    # Central downcomer pipe stub
    add_arc_shell_z(bm, 0.095, 0.105, -0.10, 0.26, 0.0, 360.0, segs=28, mat_idx=M["ss_polished"], chamfer=0.0015)
    # 2. Dual-tier Chevron / Herringbone Mist-Eliminator Baffle Plates (z_bl = +0.32..+0.45)
    add_arc_shell_z(bm, 0.298, 0.322, 0.31, 0.45, 0.0, 360.0, segs=36, mat_idx=M["flange_satin"], chamfer=0.002)
    for tier_z, sign_t in ((0.35, 1.0), (0.42, -1.0)):
        for bi in range(-4, 5):
            bx = bi * 0.062
            chord = 2.0 * math.sqrt(max(0.005, 0.295 * 0.295 - bx * bx))
            if chord < 0.08:
                continue
            add_box(
                bm,
                Vector((bx, 0.0, tier_z)),
                (0.006, chord * 0.96, 0.058),
                mat_idx=M["bronze"] if sign_t > 0 else M["ss_polished"],
                rot_euler=Euler((0.0, sign_t * math.radians(32.0), 0.0), "XYZ"),
            )
    # 3. Upper Wire-Mesh Demister Pad (z_bl = +0.49..+0.57)
    add_arc_shell_z(bm, 0.288, 0.322, 0.48, 0.57, 0.0, 360.0, segs=36, mat_idx=M["flange_satin"], chamfer=0.002)
    add_chamfered_disc(bm, Vector((0.0, 0.0, 0.525)), 0.292, 0.068, chamfer=0.004, segs=32, mat_idx=M["filter_cloth"])
    # Top hold-down cross bars
    for ang_deg in (0.0, 60.0, 120.0):
        add_box(bm, Vector((0.0, 0.0, 0.565)), (0.58, 0.016, 0.012), mat_idx=M["ss_polished"], rot_euler=Euler((0.0, 0.0, math.radians(ang_deg)), "XYZ"))
    # Lower anti-vortex baffle cross (z_bl = -0.14)
    add_box(bm, Vector((0.0, 0.0, -0.14)), (0.42, 0.012, 0.065), mat_idx=M["flange_satin"])
    add_box(bm, Vector((0.0, 0.0, -0.14)), (0.012, 0.42, 0.065), mat_idx=M["flange_satin"])

    obj_int = finalize_bmesh_to_object(bm, "SEP_INTERNALS", mats, location_bl=origin_bl)
    set_node_extras(obj_int, part_id="part-separator", unit_id="VACUUM_SEPARATION_UNIT", role="secondary", layer="internals")
    objs.append(obj_int)

    return objs


def build_vac_pump_set(
    mats: dict[str, bpy.types.Material], ports_map: dict[str, dict[str, Any]]
) -> list[bpy.types.Object]:
    """
    6# Liquid-Ring Vacuum Pump + Eccentric Multi-Blade Rotor + Vertical Silencer:
      1. VAC_PUMP_BODY  (Skid base, rear motor, eccentric casing with front glass window, exact ports)
      2. VAC_PUMP_ROTOR (Pivot [-2.95, 0.58, -0.15], rotates around Three Z = Blender -Y!)
      3. VAC_SILENCER   (Vertical louvered exhaust acoustic silencer)
    """
    pivot_bl = three_to_bl([-2.95, 0.58, -0.15])
    q_z_three = quat_align_z(Vector((0, -1, 0)))  # Along Three +Z (Blender -Y)
    objs: list[bpy.types.Object] = []

    # --- 1. VAC_PUMP_BODY ---
    bm = bmesh.new()
    # Heavy steel-blue base skid (Three y = 0..0.14 -> local z_bl = -0.58..-0.44; Three z = -0.72..+0.08 -> local y_bl = -0.23..+0.57)
    add_beveled_box(bm, Vector((0.0, 0.17, -0.51)), (0.40, 0.78, 0.14), bevel=0.006, mat_idx=M["steel_blue"])
    # Support pedestals under pump & motor
    add_beveled_box(bm, Vector((0.0, -0.02, -0.32)), (0.28, 0.24, 0.24), bevel=0.006, mat_idx=M["steel_blue"])
    add_beveled_box(bm, Vector((0.0, 0.36, -0.32)), (0.26, 0.32, 0.24), bevel=0.006, mat_idx=M["steel_blue"])

    # Rear finned drive motor (local y_bl = +0.19 .. +0.55) + coupling guard (+0.08 .. +0.19)
    add_finned_motor(bm, Vector((0.0, 0.38, 0.0)), Vector((0, 1, 0)), radius=0.148, length=0.34, mat_body=M["motor_navy"], mat_accent=M["flange_satin"], fin_count=14, add_jbox=True)
    add_chamfered_disc(bm, Vector((0.0, 0.14, 0.0)), 0.088, 0.11, chamfer=0.004, segs=24, mat_idx=M["flange_satin"], axis_quat=q_z_three)

    # Eccentric Liquid-Ring Cylindrical Casing (shifted slightly (-0.018, 0, +0.020) relative to shaft axis for genuine eccentric ring!)
    ecc = Vector((-0.018, 0.0, 0.020))
    # Rear closed port plate (local y_bl = +0.075..+0.095)
    add_chamfered_disc(bm, Vector((ecc.x, 0.085, ecc.z)), 0.205, 0.026, chamfer=0.004, segs=40, mat_idx=M["steel_blue"], axis_quat=q_z_three)
    # Hollow outer casing barrel (local y_bl = -0.195..+0.075)
    # Build using hollow cylinder along Blender Y
    segs = 44
    r_in, r_out = 0.174, 0.202
    y0, y1 = -0.195, 0.075
    r0_in = [bm.verts.new((ecc.x + r_in * math.cos(2 * math.pi * i / segs), y0, ecc.z + r_in * math.sin(2 * math.pi * i / segs))) for i in range(segs)]
    r0_out = [bm.verts.new((ecc.x + r_out * math.cos(2 * math.pi * i / segs), y0, ecc.z + r_out * math.sin(2 * math.pi * i / segs))) for i in range(segs)]
    r1_in = [bm.verts.new((ecc.x + r_in * math.cos(2 * math.pi * i / segs), y1, ecc.z + r_in * math.sin(2 * math.pi * i / segs))) for i in range(segs)]
    r1_out = [bm.verts.new((ecc.x + r_out * math.cos(2 * math.pi * i / segs), y1, ecc.z + r_out * math.sin(2 * math.pi * i / segs))) for i in range(segs)]
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((r0_out[i], r0_out[j], r1_out[j], r1_out[i])).material_index = M["steel_blue"]
        bm.faces.new((r1_in[i], r1_in[j], r0_in[j], r0_in[i])).material_index = M["graphite"]
        bm.faces.new((r0_in[i], r0_in[j], r0_out[j], r0_out[i])).material_index = M["flange_satin"]
        bm.faces.new((r1_out[i], r1_out[j], r1_in[j], r1_in[i])).material_index = M["steel_blue"]

    # Front Bolted Bezel Flange + High-Clarity Viewing Glass Window (local y_bl = -0.22..-0.195, Three z = +0.045..+0.07)
    r_w_in, r_w_out = 0.155, 0.218
    yw0, yw1 = -0.222, -0.195
    w0_in = [bm.verts.new((ecc.x + r_w_in * math.cos(2 * math.pi * i / segs), yw0, ecc.z + r_w_in * math.sin(2 * math.pi * i / segs))) for i in range(segs)]
    w0_out = [bm.verts.new((ecc.x + r_w_out * math.cos(2 * math.pi * i / segs), yw0, ecc.z + r_w_out * math.sin(2 * math.pi * i / segs))) for i in range(segs)]
    w1_in = [bm.verts.new((ecc.x + r_w_in * math.cos(2 * math.pi * i / segs), yw1, ecc.z + r_w_in * math.sin(2 * math.pi * i / segs))) for i in range(segs)]
    w1_out = [bm.verts.new((ecc.x + r_w_out * math.cos(2 * math.pi * i / segs), yw1, ecc.z + r_w_out * math.sin(2 * math.pi * i / segs))) for i in range(segs)]
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((w0_out[i], w0_out[j], w1_out[j], w1_out[i])).material_index = M["flange_satin"]
        bm.faces.new((w1_in[i], w1_in[j], w0_in[j], w0_in[i])).material_index = M["flange_satin"]
        bm.faces.new((w0_in[i], w0_in[j], w0_out[j], w0_out[i])).material_index = M["flange_satin"]
        bm.faces.new((w1_out[i], w1_out[j], w1_in[j], w1_in[i])).material_index = M["flange_satin"]
    add_bolt_circle(bm, Vector((ecc.x, -0.226, ecc.z)), Vector((0, -1, 0)), 0.192, 0.0065, 0.014, 10, mat_idx=M["carbide"])
    # Transparent borosilicate front viewing window so VAC_PUMP_ROTOR is clearly visible!
    add_cylinder(bm, Vector((ecc.x, -0.208, ecc.z)), 0.158, 0.158, 0.012, segs=36, mat_idx=M["glass"], axis_quat=q_z_three)

    # Top discharge boss mating cleanly with VAC_SILENCER at x=-3.10 (local x = -0.15, z_bl = +0.20..+0.30)
    add_cylinder(bm, Vector((-0.15, 0.0, 0.23)), 0.068, 0.068, 0.14, segs=24, mat_idx=M["steel_blue"])
    add_chamfered_disc(bm, Vector((-0.15, 0.0, 0.295)), 0.095, 0.018, chamfer=0.003, segs=24, mat_idx=M["flange_satin"])

    # EXACT PORTS: P-VAC-SUCTION ([-2.80, 0.86, -0.15]) & P-VAC-SEAL-IN ([-3.18, 0.58, -0.15])
    for pid, neck in [("P-VAC-SUCTION", 0.125), ("P-VAC-SEAL-IN", 0.065)]:
        p = ports_map[pid]
        add_flanged_nozzle(bm, p["xyz"], p["normal"], p["diameter"], neck, pivot_bl, mat_neck=M["steel_blue"], mat_flange=M["flange_satin"], bolt_count=6)

    obj_body = finalize_bmesh_to_object(bm, "VAC_PUMP_BODY", mats, location_bl=pivot_bl)
    set_node_extras(obj_body, part_id="part-vac-pump", unit_id="VACUUM_SEPARATION_UNIT", role="secondary", layer="mechanical")
    objs.append(obj_body)

    # --- 2. VAC_PUMP_ROTOR (Pivot [-2.95, 0.58, -0.15], rotates around Three Z = Blender -Y!) ---
    bm = bmesh.new()
    # Central bronze hub & stainless shaft nose
    add_chamfered_disc(bm, Vector((0.0, -0.06, 0.0)), 0.056, 0.24, chamfer=0.004, segs=24, mat_idx=M["bronze"], axis_quat=q_z_three)
    add_chamfered_disc(bm, Vector((0.0, -0.185, 0.0)), 0.032, 0.022, chamfer=0.003, segs=20, mat_idx=M["ss_polished"], axis_quat=q_z_three)
    # 12 Curved/Angled Radial Impeller Vanes (R = 0.054 .. 0.145)
    for k in range(12):
        ang = 2.0 * math.pi * k / 12.0
        r_mid = 0.099
        bx = r_mid * math.cos(ang)
        bz = r_mid * math.sin(ang)
        # Blade oriented radially with slight forward curve angle
        rot_b = Euler((0.0, -(ang + math.radians(14.0)), 0.0), "XYZ")
        add_beveled_box(bm, Vector((bx, -0.06, bz)), (0.092, 0.22, 0.011), bevel=0.0015, mat_idx=M["bronze"], rot_euler=rot_b)
    # Thin front & rear shroud rings tying the vanes visually
    for sy in (-0.165, 0.045):
        add_cylinder(bm, Vector((0.0, sy, 0.0)), 0.078, 0.078, 0.010, segs=24, mat_idx=M["copper"], axis_quat=q_z_three)

    obj_rot = finalize_bmesh_to_object(bm, "VAC_PUMP_ROTOR", mats, location_bl=pivot_bl)
    set_node_extras(obj_rot, part_id="part-vac-pump", unit_id="VACUUM_SEPARATION_UNIT", role="secondary", layer="mechanical")
    objs.append(obj_rot)

    # --- 3. VAC_SILENCER (origin [-3.10, 1.34, -0.15], y = 0.88..1.80 -> local z_bl = -0.46..+0.46) ---
    origin_sil = three_to_bl([-3.10, 1.34, -0.15])
    bm = bmesh.new()
    # Bottom mating flange (z_bl = -0.45)
    add_chamfered_disc(bm, Vector((0.0, 0.0, -0.45)), 0.095, 0.018, chamfer=0.003, segs=24, mat_idx=M["flange_satin"])
    add_bolt_circle(bm, Vector((0.0, 0.0, -0.45)), Vector((0, 0, 1)), 0.078, 0.0055, 0.024, 6, mat_idx=M["carbide"])
    add_cylinder(bm, Vector((0.0, 0.0, -0.39)), 0.068, 0.068, 0.11, segs=24, mat_idx=M["ss_brushed"])
    # Main cylindrical acoustic chamber (z_bl = -0.34 .. +0.26, R = 0.114)
    add_chamfered_disc(bm, Vector((0.0, 0.0, -0.04)), 0.114, 0.60, chamfer=0.008, segs=36, mat_idx=M["ss_brushed"])
    # Upper stacked louvered exhaust diffuser rings (z_bl = +0.27 .. +0.42)
    add_cylinder(bm, Vector((0.0, 0.0, 0.34)), 0.072, 0.072, 0.16, segs=24, mat_idx=M["graphite"])
    for li in range(5):
        lz = 0.28 + li * 0.032
        add_cylinder(bm, Vector((0.0, 0.0, lz)), 0.118, 0.088, 0.018, segs=32, mat_idx=M["flange_satin"])
    # Top conical weather rain-cap (z_bl = +0.42..+0.46)
    add_cylinder(bm, Vector((0.0, 0.0, 0.445)), 0.122, 0.015, 0.036, segs=32, mat_idx=M["steel_blue"])

    obj_sil = finalize_bmesh_to_object(bm, "VAC_SILENCER", mats, location_bl=origin_sil)
    set_node_extras(obj_sil, part_id="part-vac-pump", unit_id="VACUUM_SEPARATION_UNIT", role="secondary", layer="mechanical")
    objs.append(obj_sil)

    return objs


def build_water_tank_simple(
    mats: dict[str, bpy.types.Material], ports_map: dict[str, dict[str, Any]]
) -> bpy.types.Object:
    """WATER_TANK_SIMPLE: Compact vertical seal-water recirculation tank (center [-3.65, 0.95, -0.15], R=0.25)."""
    origin_bl = three_to_bl([-3.65, 0.95, -0.15])
    bm = bmesh.new()
    # Straight shell y_three = 0.54..1.40 -> local z_bl = -0.41..+0.45
    add_chamfered_disc(bm, Vector((0.0, 0.0, 0.02)), 0.250, 0.86, chamfer=0.004, segs=40, mat_idx=M["ss_brushed"])
    add_elliptical_head_z(bm, 0.250, 0.01, 0.11, -0.41, is_bottom=True, segs=40, rings=8, mat_idx=M["ss_brushed"])
    add_elliptical_head_z(bm, 0.250, 0.01, 0.11, 0.45, is_bottom=False, segs=40, rings=8, mat_idx=M["ss_brushed"])
    # Top breather cap (y_three = 1.56..1.58 -> z_bl = +0.61)
    add_chamfered_disc(bm, Vector((0.0, 0.0, 0.59)), 0.048, 0.055, chamfer=0.004, segs=20, mat_idx=M["flange_satin"])
    # 3 compact legs down to floor (z_bl = -0.95)
    for k in range(3):
        ang = math.radians(k * 120.0 + 90.0)
        lx, ly = 0.215 * math.cos(ang), 0.215 * math.sin(ang)
        add_cylinder_between(bm, Vector((lx, ly, -0.94)), Vector((lx, ly, -0.38)), 0.022, 0.022, segs=14, mat_idx=M["steel_blue"])
        add_chamfered_disc(bm, Vector((lx, ly, -0.94)), 0.048, 0.018, chamfer=0.003, segs=16, mat_idx=M["flange_satin"])
    # Front glass level sight tube (Blender -Y = -0.275)
    add_cylinder_between(bm, Vector((0.0, -0.278, -0.32)), Vector((0.0, -0.278, 0.34)), 0.012, 0.012, segs=12, mat_idx=M["glass"])
    for gz in (-0.32, 0.34):
        add_cylinder_between(bm, Vector((0.0, -0.245, gz)), Vector((0.0, -0.285, gz)), 0.011, 0.011, segs=10, mat_idx=M["flange_satin"])

    # Exact ports: P-WT-OUT ([-3.37, 0.58, -0.15]) & P-WT-DRAIN ([-3.65, 0.37, -0.15])
    for pid, neck in [("P-WT-OUT", 0.055), ("P-WT-DRAIN", 0.075)]:
        p = ports_map[pid]
        add_flanged_nozzle(bm, p["xyz"], p["normal"], p["diameter"], neck, origin_bl, mat_neck=M["ss_brushed"], mat_flange=M["flange_satin"], bolt_count=4)

    obj = finalize_bmesh_to_object(bm, "WATER_TANK_SIMPLE", mats, location_bl=origin_bl)
    set_node_extras(obj, part_id="part-water-tank", unit_id="VACUUM_SEPARATION_UNIT", role="secondary", layer="shell")
    return obj


# =============================================================================
# 6. PROCESS PUMPS & SIMPLIFIED AUXILIARY MIXING UNIT (6 Nodes)
# =============================================================================

def build_horizontal_process_pump(
    name: str,
    part_id: str,
    unit_id: str,
    role: str,
    layer: str,
    origin_three: list[float],
    in_port: dict[str, Any],
    out_port: dict[str, Any],
    mats: dict[str, bpy.types.Material],
    simplified: bool = False,
) -> bpy.types.Object:
    """Clean industrial horizontal centrifugal pump aligned automatically to its suction/discharge ports."""
    origin_bl = three_to_bl(origin_three)
    bm = bmesh.new()

    n_in_bl = three_to_bl(in_port["normal"]).normalized()  # Points outward from suction face!
    motor_dir_bl = -n_in_bl  # Motor sits opposite suction nozzle!
    q_axis = quat_align_z(motor_dir_bl)

    p_in_local = three_to_bl(in_port["xyz"]) - origin_bl
    p_out_local = three_to_bl(out_port["xyz"]) - origin_bl
    floor_z = -origin_three[1]  # Local z_bl of floor y=0

    mat_skid = M["aux_matte"] if simplified else M["steel_blue"]
    mat_volute = M["aux_matte"] if simplified else M["ss_brushed"]
    mat_motor = M["aux_matte"] if simplified else M["motor_navy"]
    mat_fl = M["aux_matte"] if simplified else M["flange_satin"]

    # Base skid resting strictly at floor_z (y=0)
    skid_center = Vector((0.0, 0.0, floor_z + 0.035)) + motor_dir_bl * 0.03
    skid_len = 0.30 if simplified else 0.34
    skid_wid = 0.22 if simplified else 0.26
    add_beveled_box(
        bm,
        skid_center,
        (skid_wid, skid_wid, skid_len) if abs(motor_dir_bl.z) > 0.5 else (skid_len if abs(motor_dir_bl.x) > 0.5 else skid_wid, skid_wid if abs(motor_dir_bl.x) > 0.5 else skid_len, 0.07),
        bevel=0.004,
        mat_idx=mat_skid,
    )
    # Pump & motor support stools rising from skid to shaft center (z_bl = 0)
    stool_h = max(0.06, -floor_z - 0.14)
    add_beveled_box(bm, Vector((0, 0, floor_z + 0.07 + stool_h * 0.5)) - motor_dir_bl * 0.03, (0.12, 0.12, stool_h), bevel=0.003, mat_idx=mat_skid)
    add_beveled_box(bm, Vector((0, 0, floor_z + 0.07 + stool_h * 0.5)) + motor_dir_bl * 0.10, (0.13, 0.13, stool_h), bevel=0.003, mat_idx=mat_skid)

    # Spiral volute casing centered near local origin (slightly toward suction)
    vol_r = 0.105 if simplified else 0.122
    vol_pos = -motor_dir_bl * 0.055
    add_chamfered_disc(bm, vol_pos, vol_r, 0.088, chamfer=0.006, segs=32, mat_idx=mat_volute, axis_quat=q_axis)
    # Coupling housing
    add_chamfered_disc(bm, motor_dir_bl * 0.015, 0.052, 0.068, chamfer=0.003, segs=20, mat_idx=mat_fl, axis_quat=q_axis)

    # Drive motor (simplified smooth cylinder for PUMP_1, finned motor for process pumps)
    if simplified:
        add_chamfered_disc(bm, motor_dir_bl * 0.115, 0.082, 0.15, chamfer=0.008, segs=24, mat_idx=mat_motor, axis_quat=q_axis)
    else:
        add_finned_motor(bm, motor_dir_bl * 0.125, motor_dir_bl, radius=0.095, length=0.165, mat_body=mat_motor, mat_accent=mat_fl, fin_count=10, add_jbox=True)

    # Exact Suction & Discharge Flanged Nozzles
    neck_in = max(0.03, (p_in_local - vol_pos).length - 0.02)
    neck_out = max(0.04, (p_out_local - Vector((p_out_local.x, p_out_local.y, 0.0))).length - 0.02)
    add_flanged_nozzle(bm, in_port["xyz"], in_port["normal"], in_port["diameter"], neck_in, origin_bl, mat_neck=mat_volute, mat_flange=mat_fl, bolt_count=4)
    add_flanged_nozzle(bm, out_port["xyz"], out_port["normal"], out_port["diameter"], neck_out, origin_bl, mat_neck=mat_volute, mat_flange=mat_fl, bolt_count=4)
    # Bridge stub connecting volute center to discharge riser base if horizontally offset
    add_cylinder_between(bm, vol_pos, Vector((p_out_local.x, p_out_local.y, vol_pos.z)), out_port["diameter"] * 0.55, out_port["diameter"] * 0.55, segs=16, mat_idx=mat_volute)

    obj = finalize_bmesh_to_object(bm, name, mats, location_bl=origin_bl)
    set_node_extras(obj, part_id=part_id, unit_id=unit_id, role=role, layer=layer)
    return obj


def build_pump_4_slurry(
    mats: dict[str, bpy.types.Material], ports_map: dict[str, dict[str, Any]]
) -> bpy.types.Object:
    """PUMP_4_SLURRY: Vertical heavy submersible-style raw slurry feed pump (origin [0.85, 0.40, -1.35])."""
    origin_bl = three_to_bl([0.85, 0.40, -1.35])
    bm = bmesh.new()
    # Base ring resting at y = 0 (z_bl = -0.40)
    add_chamfered_disc(bm, Vector((0.0, 0.0, -0.375)), 0.165, 0.050, chamfer=0.005, segs=28, mat_idx=M["steel_blue"])
    # Lower slurry volute chamber (y = 0.08..0.38 -> z_bl = -0.32..-0.02)
    add_chamfered_disc(bm, Vector((0.0, 0.0, -0.15)), 0.145, 0.24, chamfer=0.008, segs=32, mat_idx=M["steel_blue"])
    # Upper vertical finned motor (y = 0.40..0.72 -> z_bl = 0.0..+0.32)
    add_finned_motor(bm, Vector((0.0, 0.0, 0.14)), Vector((0, 0, 1)), radius=0.118, length=0.28, mat_body=M["motor_navy"], mat_accent=M["flange_satin"], fin_count=12, add_jbox=False)
    # Side discharge riser elbow up to P-P4-OUT ([0.85, 0.80, -1.35] -> local (0, 0, +0.40))
    add_cylinder_between(bm, Vector((0.0, 0.0, 0.26)), Vector((0.0, 0.0, 0.38)), 0.036, 0.036, segs=18, mat_idx=M["ss_brushed"])
    # Exact ports: P-P4-IN ([0.85, 0.28, -1.56]) & P-P4-OUT ([0.85, 0.80, -1.35])
    p_in = ports_map["P-P4-IN"]
    p_out = ports_map["P-P4-OUT"]
    add_flanged_nozzle(bm, p_in["xyz"], p_in["normal"], p_in["diameter"], 0.095, origin_bl, mat_neck=M["ss_brushed"], mat_flange=M["flange_satin"], bolt_count=6)
    add_flanged_nozzle(bm, p_out["xyz"], p_out["normal"], p_out["diameter"], 0.095, origin_bl, mat_neck=M["ss_brushed"], mat_flange=M["flange_satin"], bolt_count=6)

    obj = finalize_bmesh_to_object(bm, "PUMP_4_SLURRY", mats, location_bl=origin_bl)
    set_node_extras(obj, part_id="part-pump-4", unit_id="PROCESS_PUMPS_UNIT", role="secondary", layer="mechanical")
    return obj


def build_aux_mix_tank_simple(
    mats: dict[str, bpy.types.Material], ports_map: dict[str, dict[str, Any]]
) -> bpy.types.Object:
    """
    AUX_MIX_TANK_SIMPLE: Intentionally understated, clean matte stainless diatomite mix tank
    (origin [3.35, 1.15, -0.35], R=0.48) — clean silhouette that never steals focus from the hero drum!
    """
    origin_bl = three_to_bl([3.35, 1.15, -0.35])
    bm = bmesh.new()

    # Straight cylindrical shell: y_three = 0.42..1.74 -> z_bl = -0.73..+0.59
    add_chamfered_disc(bm, Vector((0.0, 0.0, -0.07)), 0.480, 1.32, chamfer=0.005, segs=40, mat_idx=M["aux_matte"])
    # Gentle dished bottom (z_bl = -0.73 down to -0.87 -> y_three = 0.28) & gentle top lid (+0.59 to +0.71 -> y_three = 1.86)
    add_elliptical_head_z(bm, 0.480, 0.01, 0.13, -0.73, is_bottom=True, segs=40, rings=7, mat_idx=M["aux_matte"])
    add_elliptical_head_z(bm, 0.480, 0.01, 0.11, 0.59, is_bottom=False, segs=40, rings=7, mat_idx=M["aux_matte"])
    # Simple clean top rim collar
    add_chamfered_disc(bm, Vector((0.0, 0.0, 0.59)), 0.495, 0.022, chamfer=0.003, segs=40, mat_idx=M["flange_satin"])

    # 4 slender clean tubular legs down to floor (z_bl = -1.15)
    for k in range(4):
        ang = math.radians(k * 90.0 + 45.0)
        lx, ly = 0.40 * math.cos(ang), 0.40 * math.sin(ang)
        add_cylinder_between(bm, Vector((lx, ly, -1.14)), Vector((lx, ly, -0.68)), 0.026, 0.026, segs=14, mat_idx=M["aux_matte"])
        add_chamfered_disc(bm, Vector((lx, ly, -1.14)), 0.052, 0.018, chamfer=0.002, segs=16, mat_idx=M["flange_satin"])

    # Simplified top agitator bridge bar & compact cylinder motor (y_three = 1.86..2.28 -> z_bl = +0.71..+1.13)
    add_beveled_box(bm, Vector((0.0, 0.0, 0.74)), (0.94, 0.08, 0.045), bevel=0.003, mat_idx=M["aux_matte"])
    add_chamfered_disc(bm, Vector((0.0, 0.0, 0.85)), 0.088, 0.14, chamfer=0.006, segs=24, mat_idx=M["flange_satin"])
    add_chamfered_disc(bm, Vector((0.0, 0.0, 1.02)), 0.105, 0.22, chamfer=0.008, segs=24, mat_idx=M["aux_matte"])

    # All 6 exact ports on AUX_MIX_TANK_SIMPLE (clean flush simplified flanges)
    for pid, neck in [
        ("P-AUX-WATER-IN", 0.055),
        ("P-AUX-SLURRY-OUT", 0.055),
        ("P-AUX-RET-3-IN", 0.055),
        ("P-AUX-RET-5-IN", 0.075),
        ("P-AUX-BYPASS-IN", 0.075),
        ("P-AUX-DRAIN", 0.075),
    ]:
        p = ports_map[pid]
        add_flanged_nozzle(bm, p["xyz"], p["normal"], p["diameter"], neck, origin_bl, mat_neck=M["aux_matte"], mat_flange=M["flange_satin"], bolt_count=4)

    obj = finalize_bmesh_to_object(bm, "AUX_MIX_TANK_SIMPLE", mats, location_bl=origin_bl)
    set_node_extras(obj, part_id="part-aux-mix-tank", unit_id="AUXILIARY_MIXING_UNIT", role="auxiliary", layer="auxiliary")
    return obj


# =============================================================================
# 7. Port Marker Empties, GLB Export, Extras Patch & Manifest Generation
# =============================================================================

def build_port_empties(ports_data: dict[str, Any]) -> None:
    """Create lightweight non-pickable Empty anchors for all 34 ports so verify_glb.mjs & scene-3d can inspect them."""
    for p in ports_data["ports"]:
        p_name = p["portId"] if p["portId"].startswith("PORT_") else f"PORT_{p['portId']}"
        loc_bl = three_to_bl(p["xyz"])
        quat = port_normal_to_bl_quat(p["normal"])
        obj = create_empty(p_name, loc_bl, rotation_quat=quat, display_size=0.06)
        set_node_extras(obj, port_id=p["portId"], part_id=p["partId"], non_pickable=True)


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


def compute_object_bbox_three(obj: bpy.types.Object) -> dict[str, list[float]]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(depsgraph)
    mw = eval_obj.matrix_world
    min_t = [float("inf"), float("inf"), float("inf")]
    max_t = [float("-inf"), float("-inf"), float("-inf")]
    for corner in eval_obj.bound_box:
        w = mw @ Vector(corner)
        tx, ty, tz = float(w.x), float(w.z), float(-w.y)
        min_t[0] = min(min_t[0], tx)
        min_t[1] = min(min_t[1], ty)
        min_t[2] = min(min_t[2], tz)
        max_t[0] = max(max_t[0], tx)
        max_t[1] = max(max_t[1], ty)
        max_t[2] = max(max_t[2], tz)
    return {
        "min": [round(v, 4) for v in min_t],
        "max": [round(v, 4) for v in max_t],
    }


def main() -> None:
    print(f"[PrecoatDrumCAD] Blender {bpy.app.version_string}")
    print(f"[PrecoatDrumCAD] Repo root: {REPO_ROOT}")

    equipment_tree = json.loads(EQUIPMENT_TREE_PATH.read_text(encoding="utf-8"))
    ports_data = json.loads(PORTS_PATH.read_text(encoding="utf-8"))
    ports_map: dict[str, dict[str, Any]] = {p["portId"]: p for p in ports_data["ports"]}

    reset_scene()
    mats = create_material_library()

    # 1. Core Hero Drum Vacuum Filter (21 precision nodes)
    build_drum_frame_base(mats)
    build_drum_trough_shell(mats, ports_map)
    build_drum_trough_cut_front(mats)
    build_drum_agitator_rake(mats)
    build_drum_rotor_skeleton(mats)
    build_drum_filter_cloth(mats, is_cut=False)
    build_drum_filter_cloth(mats, is_cut=True)
    build_drum_precoat(mats, is_cut=False)
    build_drum_precoat(mats, is_cut=True)
    build_drum_cake(mats, is_cut=False)
    build_drum_cake(mats, is_cut=True)
    build_valve_head_four_piece(mats, ports_map)
    build_scraper_assembly(mats)
    build_screw_conveyor_set(mats)
    build_wash_spray_header(mats, ports_map)
    build_drum_drive_motor(mats)

    # 2. Secondary Vacuum & Gas-Liquid Separation Unit (7 nodes)
    build_separator_set(mats, ports_map)
    build_vac_pump_set(mats, ports_map)
    build_water_tank_simple(mats, ports_map)

    # 3. Process Pumps & Simplified Auxiliary Mixing Unit (6 nodes)
    build_pump_4_slurry(mats, ports_map)
    build_horizontal_process_pump(
        "PUMP_5_FILTRATE", "part-pump-5", "PROCESS_PUMPS_UNIT", "secondary", "mechanical",
        [-2.45, 0.32, 0.55], ports_map["P-P5-IN"], ports_map["P-P5-OUT"], mats, simplified=False
    )
    build_horizontal_process_pump(
        "PUMP_3_RETURN", "part-pump-3", "PROCESS_PUMPS_UNIT", "secondary", "mechanical",
        [1.65, 0.32, 0.45], ports_map["P-P3-IN"], ports_map["P-P3-OUT"], mats, simplified=False
    )
    build_horizontal_process_pump(
        "PUMP_2_DIATOMITE", "part-pump-2", "PROCESS_PUMPS_UNIT", "secondary", "mechanical",
        [2.35, 0.32, 0.25], ports_map["P-P2-IN"], ports_map["P-P2-OUT"], mats, simplified=False
    )
    build_aux_mix_tank_simple(mats, ports_map)
    build_horizontal_process_pump(
        "PUMP_1_WATER_SIMPLE", "part-pump-1", "AUXILIARY_MIXING_UNIT", "auxiliary", "auxiliary",
        [4.15, 0.28, -0.35], ports_map["P-P1-IN"], ports_map["P-P1-OUT"], mats, simplified=True
    )

    # 4. Port Empty Anchors (34 ports)
    build_port_empties(ports_data)

    bpy.context.view_layer.update()

    # Validate all locked mesh nodes exist & have unit scale
    locked_nodes: list[str] = equipment_tree["lockedMeshNodes"]
    for node_name in locked_nodes:
        obj = bpy.data.objects.get(node_name)
        assert obj is not None and obj.type == "MESH", f"Missing locked mesh node: {node_name}"
        sx, sy, sz = obj.scale
        assert abs(sx - 1.0) < 1e-6 and abs(sy - 1.0) < 1e-6 and abs(sz - 1.0) < 1e-6, (
            f"Unapplied scale on {node_name}: {tuple(obj.scale)}"
        )

    BLEND_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    GLB_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_OUT_PATH))
    blend1 = BLEND_OUT_PATH.with_suffix(".blend1")
    if blend1.exists():
        blend1.unlink()
    print(f"[PrecoatDrumCAD] Saved .blend: {BLEND_OUT_PATH} ({BLEND_OUT_PATH.stat().st_size:,} bytes)")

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
    print(f"[PrecoatDrumCAD] Exported .glb: {GLB_OUT_PATH} ({glb_size:,} bytes, {glb_size / (1024 * 1024):.3f} MB)")

    # Compute mesh statistics & node bounding boxes
    total_tris = 0
    nodes_manifest: dict[str, Any] = {}
    for node_name in locked_nodes:
        obj = bpy.data.objects[node_name]
        mesh = obj.data
        mesh.calc_loop_triangles()
        tris = len(mesh.loop_triangles)
        total_tris += tris
        nodes_manifest[node_name] = {
            "originThree": bl_to_three(obj.matrix_world.translation),
            "bboxThree": compute_object_bbox_three(obj),
            "triangles": tris,
            "vertices": len(mesh.vertices),
        }

    # Measure port alignment against contract
    ports_manifest = []
    for p in ports_data["ports"]:
        p_name = p["portId"] if p["portId"].startswith("PORT_") else f"PORT_{p['portId']}"
        p_obj = bpy.data.objects.get(p_name)
        assert p_obj is not None, f"Missing port object: {p_name}"
        mw = p_obj.matrix_world
        m_xyz = bl_to_three(mw.translation)
        bl_neg_y = (mw.to_3x3() @ Vector((0.0, -1.0, 0.0))).normalized()
        m_norm = bl_to_three(bl_neg_y)
        pos_err = math.dist(m_xyz, p["xyz"])
        dot = sum(a * b for a, b in zip(m_norm, p["normal"]))
        ports_manifest.append({
            "portId": p["portId"],
            "nodeName": p_name,
            "meshNode": p.get("meshNode"),
            "expectedXyz": p["xyz"],
            "measuredXyz": m_xyz,
            "positionErrorM": round(pos_err, 6),
            "expectedNormal": p["normal"],
            "measuredNormal": m_norm,
            "normalDot": round(dot, 6),
        })

    manifest = {
        "schemaVersion": 1,
        "project": equipment_tree["project"],
        "edition": "portfolio-precision-v1",
        "blenderVersion": bpy.app.version_string,
        "scriptPath": "scripts/blender/build_drum_filter.py",
        "scriptSha256": sha256_file(SCRIPT_PATH),
        "contractsSha256": {
            "equipmentTree": sha256_file(EQUIPMENT_TREE_PATH),
            "ports": sha256_file(PORTS_PATH),
        },
        "outputs": {
            "blend": "assets/source/precoat_drum_filter.blend",
            "blendBytes": BLEND_OUT_PATH.stat().st_size,
            "glb": "public/models/precoat_drum_filter.glb",
            "glbBytes": glb_size,
            "glbSizeMB": round(glb_size / (1024 * 1024), 4),
            "dracoEnabled": "KHR_draco_mesh_compression" in gltf_json.get("extensionsUsed", []),
        },
        "stats": {
            "lockedMeshNodeCount": len(locked_nodes),
            "gltfNodeCount": len(gltf_json.get("nodes", [])),
            "gltfMeshCount": len(gltf_json.get("meshes", [])),
            "gltfMaterialCount": len(gltf_json.get("materials", [])),
            "totalTriangles": total_tris,
        },
        "nodes": nodes_manifest,
        "ports": ports_manifest,
    }

    MANIFEST_OUT_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"[PrecoatDrumCAD] Wrote manifest: {MANIFEST_OUT_PATH}")
    print(
        f"[PrecoatDrumCAD] Summary: locked={len(locked_nodes)}, nodes={manifest['stats']['gltfNodeCount']}, "
        f"meshes={manifest['stats']['gltfMeshCount']}, materials={manifest['stats']['gltfMaterialCount']}, "
        f"tris={total_tris:,}, glb={glb_size / 1048576:.3f} MB, draco={manifest['outputs']['dracoEnabled']}"
    )


if __name__ == "__main__":
    main()
