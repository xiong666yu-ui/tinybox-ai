import bpy
prefs = bpy.context.preferences
cprefs = prefs.addons['cycles'].preferences
for t in ('OPTIX', 'CUDA', 'HIP', 'ONEAPI', 'METAL'):
    try:
        cprefs.compute_device_type = t
        cprefs.refresh_devices()
        devs = [(d.name, d.type, d.use) for d in cprefs.devices]
        print("TYPE", t, "->", devs)
    except Exception as e:
        print("TYPE", t, "FAILED", e)
