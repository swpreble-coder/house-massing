# Shape rules

How the massing model is built. The code follows this file.

## Units

Scott types width, depth, and height in feet.

The OBJ is centimeters. 1 OBJ unit = 1 cm. Multiply feet by 30.48 (`CM_PER_FOOT` in `src/geometry/box.ts`).

Up axis is Y.

## Box

Dimensions build a single solid rectangular box (width x depth x height, feet). No roof for now.

- Width runs along X, from -width/2 to width/2, then scaled to centimeters.
- Depth runs along Z, from -depth/2 to depth/2, then scaled to centimeters.
- Height runs along Y, from 0 to height, then scaled to centimeters.
- The lowest point is on the ground (Y = 0). The plan is centered on the origin.
- The solid is closed: 8 corners and 6 quad faces. Each face is counter-clockwise from the outside, and its normal points outward.
- One object, named `house`. One material, `walls`, a flat color in the MTL file. The name is for the file only. Structure Studios does not show it.

A 30 ft wide × 12 ft high × 100 ft deep box is 914.4 × 365.76 × 3048 cm in X, Y, Z.

## Roof overhang

Once roofs are added later: default overhang = 1 ft, still editable. It does not apply to the box.

## Structure Studios import notes

Confirmed 2026-12-02: OBJ in centimeters, Y-up, imports at correct scale.

Scott imported a centimeter file (1 unit = 1 cm, feet × 30.48), Y-up. A 30 ft width came in at the correct scale.

Confirmed 2026-12-02: the OBJ imports as a single uneditable item. The OBJ object/group name is not shown. Per-part names in the OBJ are not visible to Scott in Structure Studios. Keep sensible names anyway (they are harmless), but do not rely on them.

A hand-made OBJ written in feet (32 units wide) had come in about 13 inches wide. 32 cm is 12.6 inches, which matches an importer that reads OBJ units as centimeters.

Whether the importer flips winding: unknown.
