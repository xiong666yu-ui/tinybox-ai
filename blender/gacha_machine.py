import bpy
import bmesh
import math
import random
from mathutils import Vector, Euler

random.seed(7)

# ---------- reset ----------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------- render settings ----------
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences
cprefs = prefs.addons['cycles'].preferences
cprefs.compute_device_type = 'OPTIX'
cprefs.get_devices()
for d in cprefs.devices:
    d.use = True
scene.cycles.device = 'GPU'
scene.cycles.samples = 128
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 6
scene.cycles.transparent_max_bounces = 16
scene.cycles.transmission_bounces = 6
scene.render.film_transparent = True
scene.render.resolution_x = 1400
scene.render.resolution_y = 1700
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
try:
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Punchy'
except Exception:
    pass
scene.view_settings.exposure = -0.6

# ---------- world ----------
world = bpy.data.worlds.new("W")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes['Background']
bg.inputs[0].default_value = (0.03, 0.02, 0.09, 1)
bg.inputs[1].default_value = 0.25


# ---------- material helpers ----------
def mat(name, base=(0.8, 0.8, 0.8), rough=0.4, metal=0.0, emit=None, emit_str=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*base, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit is not None:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = emit_str
    if alpha < 1.0:
        b.inputs['Alpha'].default_value = alpha
    return m


def capsule_mat(name, col_a, col_b):
    """Two-tone capsule: top half col_a, bottom half col_b, glossy plastic."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    out = nt.nodes['Material Output']
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    gt = nt.nodes.new('ShaderNodeMath')
    gt.operation = 'GREATER_THAN'
    gt.inputs[1].default_value = 0.0
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.inputs['A'].default_value = (*col_a, 1)
    mix.inputs['B'].default_value = (*col_b, 1)
    nt.links.new(tc.outputs['Object'], sep.inputs[0])
    nt.links.new(sep.outputs['Z'], gt.inputs[0])
    nt.links.new(gt.outputs[0], mix.inputs['Factor'])
    nt.links.new(mix.outputs['Result'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.12
    b.inputs['Metallic'].default_value = 0.0
    try:
        b.inputs['Coat Weight'].default_value = 0.6
        b.inputs['Coat Roughness'].default_value = 0.05
    except Exception:
        pass
    return m


# ---------- geometry helpers ----------
def box(name, size, loc, material, bevel=0.06, seg=4):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        md = o.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = seg
        md.limit_method = 'ANGLE'
    bpy.ops.object.shade_smooth()
    try:
        o.data.use_auto_smooth = True
    except Exception:
        pass
    o.data.materials.append(material)
    return o


def cyl(name, r, depth, loc, material, verts=48, bevel=0.03, rot=None):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, location=loc, vertices=verts)
    o = bpy.context.active_object
    o.name = name
    if rot:
        o.rotation_euler = rot
    if bevel > 0:
        md = o.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = 3
        md.limit_method = 'ANGLE'
    bpy.ops.object.shade_smooth()
    o.data.materials.append(material)
    return o


def sphere(name, r, loc, material, seg=48):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=seg, ring_count=seg // 2)
    o = bpy.context.active_object
    o.name = name
    bpy.ops.object.shade_smooth()
    o.data.materials.append(material)
    return o


# ---------- materials ----------
M_BODY = mat("body", (0.045, 0.028, 0.13), rough=0.32, metal=0.55)
M_BODY2 = mat("body2", (0.085, 0.05, 0.25), rough=0.26, metal=0.65)
M_PANEL = mat("panel", (0.02, 0.014, 0.06), rough=0.4, metal=0.3)
M_NEON_P = mat("neonP", (0.42, 0.18, 1.0), rough=0.3, emit=(0.42, 0.14, 1.0), emit_str=3.2)
M_NEON_C = mat("neonC", (0.1, 0.8, 1.0), rough=0.3, emit=(0.05, 0.75, 1.0), emit_str=3.0)
M_NEON_M = mat("neonM", (0.95, 0.2, 0.85), rough=0.3, emit=(0.9, 0.15, 0.8), emit_str=3.0)
M_GLASS = mat("glass", (0.6, 0.5, 1.0), rough=0.02, metal=0.0, alpha=0.07)
M_METAL = mat("metal", (0.72, 0.72, 0.85), rough=0.16, metal=1.0)
M_DARK = mat("dark", (0.02, 0.018, 0.05), rough=0.3, metal=0.6)
M_WHITE = mat("whiteglow", (1, 1, 1), rough=0.4, emit=(0.85, 0.7, 1.0), emit_str=2.2)
M_KNOB = mat("knob", (0.55, 0.22, 1.0), rough=0.12, metal=0.2, emit=(0.4, 0.15, 1.0), emit_str=0.8)
M_BTN_C = mat("btnC", (0.05, 0.75, 0.95), rough=0.15, emit=(0.03, 0.7, 1.0), emit_str=1.6)
M_BTN_G = mat("btnG", (0.1, 0.85, 0.4), rough=0.15, emit=(0.06, 0.85, 0.35), emit_str=1.6)

CAP_COLORS = [
    ((1.0, 0.35, 0.65), (1.0, 0.95, 0.98)),
    ((0.15, 0.85, 0.95), (0.98, 0.98, 1.0)),
    ((1.0, 0.82, 0.15), (1.0, 0.45, 0.55)),
    ((0.62, 0.35, 1.0), (0.2, 0.95, 0.8)),
    ((0.25, 0.9, 0.45), (1.0, 0.95, 0.9)),
    ((1.0, 0.5, 0.2), (0.2, 0.75, 1.0)),
    ((0.95, 0.3, 0.85), (0.3, 0.9, 1.0)),
    ((0.3, 0.5, 1.0), (1.0, 0.85, 0.3)),
]
CAP_MATS = [capsule_mat("cap%d" % i, a, b) for i, (a, b) in enumerate(CAP_COLORS)]

# ---------- dimensions ----------
BW, BD, BH = 3.4, 2.0, 2.7          # glass box
BZ = 3.15                             # box center z
BASE_H = 1.55                         # lower console height
TOP_H = 0.42                          # deck height
TOP_Z = BASE_H + TOP_H / 2

# ---------- lower console (base) ----------
box("base", (4.9, 2.7, BASE_H), (0, 0, BASE_H / 2), M_BODY, bevel=0.12, seg=6)
box("baseTrim", (5.0, 2.8, 0.09), (0, 0, 0.05), M_NEON_P, bevel=0.02)

# ---------- deck ----------
box("deck", (4.3, 2.35, TOP_H), (0, 0, TOP_Z), M_BODY2, bevel=0.1, seg=6)

# deck knobs & buttons (front area of deck, visible from camera)
front_y = -BD / 2 - 0.35
# joystick on left
cyl("stickBase", 0.2, 0.1, (-1.35, front_y, TOP_Z + TOP_H / 2 + 0.04), M_DARK)
cyl("stick", 0.055, 0.62, (-1.35, front_y, TOP_Z + TOP_H / 2 + 0.35), M_METAL, bevel=0.01)
sphere("stickBall", 0.2, (-1.35, front_y, TOP_Z + TOP_H / 2 + 0.7), M_KNOB)
# 3 round buttons on right
for i, m in enumerate([M_BTN_C, M_BTN_G, M_BTN_G]):
    x = 0.55 + i * 0.62
    cyl("btnRing%d" % i, 0.24, 0.08, (x, front_y, TOP_Z + TOP_H / 2 + 0.03), M_DARK)
    cyl("btn%d" % i, 0.19, 0.14, (x, front_y, TOP_Z + TOP_H / 2 + 0.09), m, bevel=0.05)

# ---------- glass box frame (neon edges) ----------
hx, hy, hz = BW / 2, BD / 2, BH / 2
t = 0.085
cz = BZ
# 4 vertical posts
for sx in (-1, 1):
    for sy in (-1, 1):
        box("post", (t, t, BH), (sx * hx, sy * hy, cz), M_NEON_P, bevel=0.02, seg=2)
# 4 top + 4 bottom rails
for z in (cz - hz, cz + hz):
    for sy in (-1, 1):
        box("railX", (BW, t, t), (0, sy * hy, z), M_NEON_P, bevel=0.02, seg=2)
    for sx in (-1, 1):
        box("railY", (t, BD, t), (sx * hx, 0, z), M_NEON_P, bevel=0.02, seg=2)

# inner cyan frame (depth accent)
for sx in (-1, 1):
    box("innerPost", (t * 0.7, t * 0.7, BH * 0.94), (sx * (hx - 0.28), hy - 0.3, cz), M_NEON_C, bevel=0.02, seg=2)

# glass panes
box("glassL", (0.02, BD - 0.1, BH - 0.1), (-hx, 0, cz), M_GLASS, bevel=0)
box("glassR", (0.02, BD - 0.1, BH - 0.1), (hx, 0, cz), M_GLASS, bevel=0)
box("glassTop", (BW - 0.1, BD - 0.1, 0.02), (0, 0, cz + hz), M_GLASS, bevel=0)

# box floor
box("boxFloor", (BW - 0.12, BD - 0.12, 0.08), (0, 0, cz - hz + 0.06), M_PANEL, bevel=0.01)

# top light bar inside box
box("topLight", (BW - 0.9, 0.28, 0.07), (0, 0, cz + hz - 0.14), M_WHITE, bevel=0.02)

# ---------- capsules inside box (hex packed, settled) ----------
R = 0.36
floor_z = cz - hz + 0.1
placed = []
for layer in range(3):
    z = floor_z + R + layer * 0.58
    if z > cz + hz - 1.0:
        break
    off = R if layer % 2 else 0.0
    nx = int((BW - 0.3) / (R * 2.02))
    ny = int((BD - 0.3) / (R * 2.02))
    for ix in range(nx):
        for iy in range(ny):
            x = -hx + 0.2 + R + ix * (BW - 0.4 - 2 * R) / max(nx - 1, 1) + off + random.uniform(-0.05, 0.05)
            y = -hy + 0.2 + R + iy * (BD - 0.4 - 2 * R) / max(ny - 1, 1) + random.uniform(-0.05, 0.05)
            x = max(-hx + R + 0.08, min(hx - R - 0.08, x))
            y = max(-hy + R + 0.08, min(hy - R - 0.08, y))
            zz = z + random.uniform(0.0, 0.07)
            p = Vector((x, y, zz))
            if all((p - q).length > R * 1.62 for q in placed):
                placed.append(p)
                o = sphere("cap", R, p, random.choice(CAP_MATS))
                o.rotation_euler = Euler((random.uniform(-0.7, 0.7), random.uniform(-0.7, 0.7), random.uniform(0, 6.28)))
print("CAPSULES", len(placed))

# ---------- claw + held capsule ----------
claw_z = cz + hz - 0.2
cyl("clawRod", 0.07, 0.55, (0.15, 0, claw_z - 0.2), M_METAL, bevel=0.01)
cyl("clawHub", 0.2, 0.16, (0.15, 0, claw_z - 0.52), M_METAL, bevel=0.04)
held = Vector((0.15, -0.05, claw_z - 1.12))
for i in range(3):
    a = i * (2 * math.pi / 3) + 0.5
    ex = 0.15 + math.cos(a) * 0.42
    ey = math.sin(a) * 0.42
    ez = held.z + 0.12
    # finger: two segments
    mid = Vector(((0.15 + ex) / 2 + math.cos(a) * 0.18, ey / 2 + math.sin(a) * 0.18, claw_z - 0.82))
    seg1 = cyl("fingerA%d" % i, 0.045, 0.62, (Vector((0.15, 0, claw_z - 0.55)) + mid) / 2, M_METAL, bevel=0.01)
    d1 = mid - Vector((0.15, 0, claw_z - 0.55))
    seg1.rotation_euler = d1.to_track_quat('Z', 'Y').to_euler()
    seg2 = cyl("fingerB%d" % i, 0.04, 0.6, (mid + Vector((ex, ey, ez))) / 2, M_METAL, bevel=0.01)
    d2 = Vector((ex, ey, ez)) - mid
    seg2.rotation_euler = d2.to_track_quat('Z', 'Y').to_euler()
o = sphere("heldCap", R, held, CAP_MATS[1])
o.rotation_euler = Euler((0.35, 0.2, 0.4))

# ---------- marquee sign above box ----------
SIGN_Z = cz + hz + 0.62
box("signFrame", (3.9, 0.5, 0.92), (0, 0, SIGN_Z), M_BODY2, bevel=0.1, seg=5)
# neon border on sign (front face)
sw, sh = 1.86, 0.38
fy = -0.27
for sx in (-1, 1):
    box("signV", (0.07, 0.06, sh * 2 + 0.07), (sx * sw, fy, SIGN_Z), M_NEON_M, bevel=0.02, seg=2)
for sz in (-1, 1):
    box("signH", (sw * 2 + 0.07, 0.06, 0.07), (0, fy, SIGN_Z + sz * sh), M_NEON_M, bevel=0.02, seg=2)
box("signFace", (sw * 2 - 0.1, 0.04, sh * 2 - 0.1), (0, fy + 0.03, SIGN_Z), M_PANEL, bevel=0.01)
# side ears
for sx in (-1, 1):
    box("signEar", (0.42, 0.46, 0.86), (sx * 2.14, 0, SIGN_Z), M_BODY2, bevel=0.1, seg=5)
# support posts sign -> box
for sx in (-1, 1):
    cyl("signLeg", 0.07, 0.5, (sx * 1.3, 0, cz + hz + 0.12), M_METAL, bevel=0.01)

# ---------- lights ----------
def area(name, loc, rot, size, energy, color):
    l = bpy.data.lights.new(name, 'AREA')
    l.size = size
    l.energy = energy
    l.color = color
    o = bpy.data.objects.new(name, l)
    scene.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = rot
    return o


area("key", (3.5, -6.5, 6.0), (math.radians(58), 0, math.radians(28)), 4.0, 260, (0.85, 0.75, 1.0))
area("fill", (-5.5, -5.0, 3.0), (math.radians(72), 0, math.radians(-45)), 5.0, 140, (0.4, 0.55, 1.0))
area("rim", (0, 5.5, 5.0), (math.radians(-62), 0, 0), 5.0, 300, (0.8, 0.35, 1.0))
area("boxGlow", (0, -0.2, cz + hz - 0.3), (0, 0, 0), 2.2, 55, (0.85, 0.7, 1.0))
area("under", (0, -3.5, 0.4), (math.radians(100), 0, 0), 4.0, 60, (0.6, 0.35, 1.0))

# ---------- camera ----------
cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 70
cam_data.sensor_width = 36
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam
target = Vector((0, 0, 2.86))
cam.location = Vector((0, -13.6, 4.3))
direction = target - cam.location
cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()

# ---------- render ----------
scene.render.filepath = "C:/Users/yu xiong/WorkBuddy/2026-12-07-14-28-42/assets/gacha/gacha_machine.png"
bpy.ops.render.render(write_still=True)
print("RENDER_DONE")
