# Shape rules

How the massing model is built. The code follows this file.

## Units

Scott types sizes in feet.

The OBJ is centimeters. 1 OBJ unit = 1 cm. Multiply feet by 30.48 (`CM_PER_FOOT` in `src/geometry/box.ts`).

Up axis is Y. The plan is centered on the origin. The lowest point of the walls is on the ground (Y = 0).

## House

Confirmed 2026-12-02. Every build includes the rooflines, windows, doors, and everything associated with the house.

One OBJ object, named `house`. Structure Studios imports it as a single uneditable item and does not show the name. The roof and the openings are in that same file. MTL materials (`walls`, `roof`, `window`, `door`) tell them apart. The names are for the file only.

## Walls

Width runs along X, from -width/2 to width/2, then scaled to centimeters.

Depth runs along Z, from -depth/2 to depth/2, then scaled to centimeters.

Wall height is the eave height at the wall line. See Roof for how that line meets the roof.

A 30 ft wide × 12 ft eave × 100 ft deep house is 914.4 × 365.76 × 3048 cm at the walls, before the roof overhang.

## Roof

Confirmed 2026-12-04 by Scott.

The roof is built from planes.

- **Gable.** Two slopes. The ridge runs along the width (X) or the depth (Z).
- **Hip.** The same pitch on all four sides. The ridge runs along the longer side. A square plan comes to a point.
- **Shed.** One slope. The high edge runs along the chosen ridge direction. It sits on the −X side when the ridge runs along the depth, and on the −Z side when the ridge runs along the width. The low wall is the wall height. The high side is wall height plus span × pitch.
- **Flat.** A level lid. Pitch is not used. A gable, hip, or shed with pitch 0 is built as a flat roof.

Pitch is rise per 12 of run. A traced ridge length, when assigned, is the ridge height from the ground and sets the pitch. The run is half the span across the ridge for a gable, half the shorter side for a hip, and the full span across the ridge for a shed.

**Overhang.** Standard overhang is 1 ft (`STANDARD_OVERHANG_FT` in `src/geometry/box.ts`), still editable, including 0.

**Plane convention (confirmed 2026-12-04 by Scott).** Wall height is the eave height where the roof plane meets the wall line. The plane passes through that line and extends outward by the overhang, dropping by overhang × pitch. The outer eave edge is at `wall height − overhang × pitch`.

Example. Walls 30 ft wide, 100 ft deep, 12 ft high. Gable 6/12 with the ridge along the 100 ft depth. Overhang 1 ft.

- Half-span is 15 ft. Ridge height is 12 + 15 × 0.5 = 19.5 ft.
- Eave edge is 12 − 1 × 0.5 = 11.5 ft.
- Overall size is 32 ft in X, 102 ft in Z, 19.5 ft at the ridge.

**Thickness (confirmed 2026-12-04 by Scott).** A zero-thickness overhang is not a closed solid. The outer surface is the roof plane. The soffit is that plane dropped 4 inches vertically (`ROOF_THICKNESS_FT` = 1/3 in `src/geometry/house.ts`). Over the rooms the attic is part of the solid, so there is no soffit inside the walls. The visible wall meets the soffit, 4 inches below the wall-top line. A fascia closes the outer edge. With overhang 0 there is no fascia and no soffit; the walls run up to the roof plane.

An overhang that would put the outer soffit through the ground is rejected.

## Windows and doors

Confirmed 2026-12-04 by Scott.

An opening is a rectangle on one wall: front (−Z), back (+Z), left (−X), or right (+X).

- Width and height are the sides of the rectangle.
- Offset is the distance from the left corner as you stand outside the wall. On a head-on photo, the left of the picture is that corner, once the same photo has a width line (front or back) or a depth line (left or right). The ground is the bottom of the wall-height or eave line on that photo.
- Sill is the height of the bottom above the ground. A door's sill is 0.

They can be traced or typed. The list stays editable. The preview updates before export. An opening that does not sit inside its wall, below the eave line, is left out of the file until the numbers fit.

**Mesh (confirmed 2026-12-04 by Scott).** The opening is not cut out of the wall. Cutting a hole needs a much larger mesh, and Structure Studios would not show the piece as a separate named object anyway. Each opening is its own closed box, 4 inches thick: 1 inch sunk into the wall and 3 inches proud of it (`PANEL_EMBED_FT` = 1/12, `PANEL_PROTRUDE_FT` = 3/12). Windows use the MTL color `window`. Doors use `door`. The box is the smallest closed shape that still reads against the wall.

## Windows and doors on a plan part

Proposed 2026-12-06. Awaiting Scott's confirmation. Each rule in this section is a default until Scott confirms it.

These rules are for a plan part. The confirmed wing rules above stay as they are, including the 4 inch panel.

An opening belongs to one part and one wall of that part. The part is that part's `name`. The wall is `front`, `rear`, `left`, or `right`.

The wall is one side of the part's wall rectangle. Spec X increases to the left. Spec Y is stored as Z and increases to the front. Centering the plan does not change those directions.

- `front` is the side at maximum Z.
- `rear` is the side at minimum Z.
- `left` is the side at maximum X.
- `right` is the side at minimum X.

Offset, sill, width, and height are feet.

Offset is measured from the left corner of that wall as you stand outside it. That corner is the left edge of a head-on photo of the wall. Offset increases toward the right of that photo.

On the front wall, the left corner is the minimum X corner and offset increases toward +X. On the rear wall, the left corner is the maximum X corner and offset increases toward −X. On the left wall, the left corner is the maximum Z corner and offset increases toward −Z. On the right wall, the left corner is the minimum Z corner and offset increases toward +Z.

Sill is the height of the opening bottom above patio grade. Patio grade is Y = 0.

Width runs along the wall. Height runs up from the sill.

`type` is `window`, `door`, or `garage_door`.

Each opening is its own closed box, 2 inches deep. 1 inch stands proud of the wall face. 1 inch sits in the wall. The wall is not cut.

One MTL material per type. `window` is glass blue-gray. `door` is darker. `garage_door` is lighter.

The OBJ object name is `<type>_<part>_<wall>_<n>`. `<part>` is the part name. `<n>` starts at 1 for that type on that wall, in list order.

An opening that crosses the left edge, crosses the right edge, sits below patio grade, or rises above the eave is left out of the file. The page names each limit it crosses. A part with no wall cannot take an opening.

The eave of a level wall is the wall height. A rectangular opening on a sloping wall stays under the lowest eave along its width.

The list is optional on the part. Lengths are feet.

```json
"openings": [
  {
    "type": "window",
    "wall": "front",
    "offset": 6,
    "sill": 3,
    "width": 4,
    "height": 5
  }
]
```

## Photo scale

Photo scale: each photo is scaled by one known reference length drawn on it; traced lengths are measured in that photo's feet-per-pixel. Assumes a head-on photo.

A traced line has one length. A traced rectangle has a horizontal span and a vertical span. Width, depth, wall height, eave, and ridge read a single length (the line, or the longer side of a rectangle). Eave sets the wall height. Ridge sets the ridge height, and from that the pitch. A rectangle assigned as a window or a door also keeps its place on the wall, as above.

## Structure Studios import notes

Confirmed 2026-12-02: OBJ in centimeters, Y-up, imports at correct scale.

Scott imported a centimeter file (1 unit = 1 cm, feet × 30.48), Y-up. A 30 ft width came in at the correct scale.

Confirmed 2026-12-02: the OBJ imports as a single uneditable item. The OBJ object/group name is not shown. Per-part names in the OBJ are not visible to Scott in Structure Studios. Keep sensible names anyway (they are harmless), but do not rely on them. Roof and openings have to be in the same house file; the MTL colors are what make them readable.

A hand-made OBJ written in feet (32 units wide) had come in about 13 inches wide. 32 cm is 12.6 inches, which matches an importer that reads OBJ units as centimeters.

Whether the importer flips winding: unknown.

Confirmed 2026-12-04: Scott imported `samples/house_30x100x12_gable.obj`. It imported as it should, with the roof, windows, and doors at the correct scale.

## Wings

Proposed 2026-12-04. Awaiting Scott's confirmation.

A house is a list of wings. Each wing is a box with a width, a depth, a wall height, and a plan offset. Each wing has its own roof. The roof is a gable, a hip, a shed, or a flat lid, with its own pitch and its own ridge direction, plus the standard 1 ft overhang.

Wings may overlap. Where two roofs cross, the valley is the line where the surfaces meet. Keep both solids. Do not cut them with a boolean. Structure Studios imports the whole file as one solid item.

A cross gable is a wing whose ridge runs perpendicular to the main roof.

The overall wall footprint does not count overhangs or decks. That footprint is what a typed width and depth measure. The plan is centered on the origin, and the base of the walls is at Y = 0.

A house with one wing and no chimney or deck is still one OBJ object named `house`. That keeps the confirmed sample unchanged. Added wings, chimneys, and decks use object names such as `wing_main`, `roof_main`, `chimney_1`, `deck_upper`, `posts_upper`, and `railing_upper`. The names are for the file. Structure Studios does not show them.

## Roof without walls

Proposed 2026-12-05. Awaiting Scott's confirmation.

A wing can be a roof with no walls. `walls` is false. The plan, the eave height, and the roof stay the same. The file contains that roof and no wall box. Openings are not allowed, because there is no wall to hold them.

Use this for a covered area. A shed or a flat lid can omit its walls. A hip or a gable without walls is not built.

The roof is a closed shell. The top is the roof plane. The soffit is that plane dropped 4 inches across the whole plan, not only under the overhang. The fascia closes the outer edge. There is no floor. The wing still needs an overhang, so the shell has thickness.

For a shed, the wing height is still the low side. The high side, where the roof meets the taller wall, is wing height plus the span times the pitch. The span is the full plan across the ridge.

## Plan outline

Proposed 2026-12-06. Awaiting Scott's confirmation.

A part can use a wall polygon and a roof polygon instead of a width and a depth. The roof polygon is the eave outline. The wall polygon sits inside it. The gap is the overhang. The plan is still centered on the wall polygons. A part with an empty wall polygon is a roof only.

On the 95 ft house, spec X points to the left and spec Y points to the front. The origin is the rear-right roof corner. The model stores spec X as its X and spec Y as its Z, then centers the walls. Y in the file is still up.

## Ridge, hip, and gable

Proposed 2026-12-06. Awaiting Scott's confirmation.

A roof can be set by a ridge segment, a ridge height, and a pitch. The surface height is the ridge height minus the pitch times the run that sets that plane. A gable end keeps the ridge running so the slope does not fall off that end, and that wall is a vertical triangle. A hip end stops the ridge, and the slope falls away from that endpoint. One end can be a gable and the other a hip.

Where two parts overlap, both solids stay.

## Shed toward the rear

Proposed 2026-12-06. Awaiting Scott's confirmation.

The confirmed shed keeps its high side on the −X or −Z side. A part may instead put the low side at the rear, toward −Z after the mapping above. The low edge is the wall height when the part has walls. A roof-only shed may give the high edge height and the low edge height directly. The rear metal porch uses that form.

## Apex roof

Proposed 2026-12-06. Awaiting Scott's confirmation.

A polygonal plan can rise to one apex. Each face is a plane from one eave edge to the apex. The apex height is the height listed for that part.

## Chimney

Proposed 2026-12-04. Awaiting Scott's confirmation.

A chimney is a rectangular box. It starts at the ground and stops 3 ft above the highest roof surface under its footprint. The 3 ft clearance is editable. The chimney uses the MTL color `chimney`, a brick color.

## Decks and porches

Proposed 2026-12-04. Awaiting Scott's confirmation.

A deck or a porch is a flat slab 1 ft thick. The top of the slab is at a set floor height. Square posts, or round columns, run from the ground up to the slab. A round column is a cylinder with 12 to 16 sides. The posts are about 8 ft apart. A railing is a band 3 ft tall, modeled as a thin box about 2 in thick, along the open edges.

Decks can stack. An upper deck can be the roof of a covered patio below. The slab uses the MTL color `deck`. The posts use `post`. The railing uses `railing`.

A window or a door still belongs to one wing's wall.

## Window shapes

Proposed 2026-12-04. From Scott's feedback. Awaiting Scott's confirmation.

Each window has its own width, height, and sill height. Windows on a house are not all the same size. Tall, short, wide, and narrow units are normal.

A window on a gable end may sit above the eave when the whole rectangle stays inside the gable triangle.

## Window groups

Proposed 2026-12-04. From Scott's feedback. Awaiting Scott's confirmation.

When several windows are together, they sit side by side and touch as one group. There is no wall between them. They share a sill and a head height. Each unit can have its own width. A group is placed by one offset on the wall.

A group is a row of adjacent proud boxes. A single window is a group of one unit. Doors can be in a group too, such as French doors beside windows.

## 11. Stairs

Proposed 2026-12-05, from Scott's feedback. Awaiting confirmation.

A flight of stairs is a run of solid steps. The default rise is 7 inches and the default tread is 11 inches, and both stay editable. The flight has a width and goes from one level down to another. The step count is the number of rises needed to cover the drop, rounded up. The top of the highest step meets the upper level. The bottom of the lowest step meets the ground or a landing.

A landing is a flat slab, like a small deck, with optional posts. Stairs can go from a deck to a landing to the ground in two or more flights, and flights can change direction at a landing. Railing on stairs is optional. When it is on, it follows the deck railing: a band 3 ft tall, about 2 inches thick, along the open sides.

## 12. Deck outlines

Proposed 2026-12-05, from Scott's feedback. Awaiting confirmation.

A deck's outline can be any simple polygon, not just a rectangle, so an angled or octagonal bump is one outline. Posts sit under the corners and along the edges, about 8 ft apart. A rectangular deck is a four-corner outline.

## Patio grade

Confirmed 2026-12-06 by Scott.

Heights are measured from patio grade. Y = 0 is the patio level, not the finished floor. Wall height, eave height, ridge height, and a chimney crown are feet above that grade.

## Rear slope below the front walls

Confirmed 2026-12-06 by Scott.

A main block can keep tall front walls and let the rear roof continue at the same pitch down to a lower eave. The wall polygon stops with the tall walls. The roof polygon may run past that wall, so the rear overhang is longer than the side overhang. On this house the rear roof edge is near plan y 21.6, about 4 ft farther back than the old eave, and the eave there is about 16 ft. A dormer face on that slope sits on the new rear eave line.

## One-story hip in a gap

Confirmed 2026-12-06 by Scott.

A short hip may sit between a taller block and a bay. Its eave is its own height. When the photos do not show the ridge, the pitch is an estimate and the sample says so. The hip stays off the bay and off the taller block. On this house that part is `left_small_1story_hip`.

## Export

Confirmed 2026-12-07 by Scott.

Every model export also produces a top-down plan PNG. The image is drawn from the model, not from a photo. The front of the house is at the top.

Each part is numbered and labeled with its name, its length and width in feet and inches, its wall or eave height above patio grade, its ridge or top height, and its roof pitch where it has one. Length runs left to right. Width runs front to back. Dimension lines sit on the part edges where they stay legible. A part whose label would collide is listed in a numbered table beside the plan.

A polygon part shows its bounding length and width. A simple outline also shows its edge lengths. Any other outline is marked polygon.

The sheet shows the overall width and depth at the walls and at the roof edge. Heights are feet above patio grade.

## Later

Not a rule. More complex roofs (intersecting wings, valleys, dormers) may need refining later.
