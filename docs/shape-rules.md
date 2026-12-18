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

## Photo scale

Photo scale: each photo is scaled by one known reference length drawn on it; traced lengths are measured in that photo's feet-per-pixel. Assumes a head-on photo.

A traced line has one length. A traced rectangle has a horizontal span and a vertical span. Width, depth, wall height, eave, and ridge read a single length (the line, or the longer side of a rectangle). Eave sets the wall height. Ridge sets the ridge height, and from that the pitch. A rectangle assigned as a window or a door also keeps its place on the wall, as above.

## Color-coded anchor scaling

Confirmed 2026-12-17 by Scott.

Scott provides an aerial photo and one or more perspective photos with matching color-coded dimension lines on both. One color is one wing, or one group that shares an eave height. The aerial has a FRONT arrow.

Scott marks a few known dimensions as scale anchors: lengths on the aerial, and eave heights or pitches on the perspectives. He does not mark every wall.

Calibrate pixel scale from those known color-coded lines on the aerial and on the perspectives. Derive the remaining widths, depths, and eave heights from the photos. On delivery, report which dimensions were given anchors and which were scaled.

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

## Aerial-first build order

Confirmed 2026-12-14 by Scott.

Start every build from the aerial photo. Get the main house right first.

The main-house perimeter (the outline Scott traces in green on the aerial) is one eave height. Build it from rectangular boxes only (`wings` with `x`, `z`, `width`, `depth`). No polygon outline part. The app builds rectangles only for now.

Each gable or hip with its own ridge line is a separate part (its own wing), so it can be adjusted on its own after reviewing the perspective photos.

Then use the perspective and ground photos and Scott's measurements to adjust heights, pitches, and the lower parts outside the main perimeter (porches, bays, lower wings).

A secondary wing's ridge rising above the main roof near where they meet is normal wing geometry, not an error.

## Perspective verification checks

Confirmed 2026-12-17 by Scott.

Before delivering any massing model, run these six checks against the perspective, drone, and aerial photos:

1. **Fewest main boxes.** Start with one continuous main roof box. Add another main-height box only when a perspective photo confirms a real step in the wall or roofline, never from a shadow or dimension mark on the aerial alone.
2. **Trace one eave line.** Follow the continuous gutter line left to right across the front and sides in the perspective photos. Parts sharing that gutter get the same eave height, anchored to Scott's measurements (or ~9–10 ft per story when unmeasured) rather than an older guess.
3. **Run projecting wings into the main roof.** Extend every front or side gable and bay deep enough that its roof ties cleanly into the main roof slope instead of stopping at the main wall face.
4. **Split pitches by roof type.** Read the main roof pitch and the steeper accent gable pitches separately from the perspective photos, and match the porch roof slope (shed/hip) instead of defaulting to flat.
5. **Side-by-side photo check before delivery.** Render a 3/4 preview from the same angle as a drone or ground photo and compare them part by part. Fix any missing bump-out, wrong eave step, or extra box before sending the link.
6. **Top-down aerial check before delivery.** Render a top-down preview and compare it directly to the straight-down aerial photo. Verify hip and gable ridge directions (a `hip` roof automatically runs its ridge along whichever of `width` or `depth` is longer), projection depths (such as a porch versus the adjacent front gable), corner alignments and valleys (such as the garage and the rear hip wings), and side bump-out positions along the main walls. Fix any mismatch before sending.

## Pre-export visual review

Confirmed 2026-12-18 by Scott.

Once the massing model is built from the color-coded anchors and the aerial-first order, do not export the OBJ yet.

Render and send 3/4 perspective images and an aerial (top-down) image of the model first. Then compare those perspectives and the top-down view to the real photos, using the perspective verification checks. Update the model where it does not match.

Export the OBJ and deliver the finished model only after the views match. On delivery, still report which dimensions were given anchors and which were scaled.

## Nested gable

Confirmed 2026-12-14 by Scott.

Nested gable (gable extension): a large front gable with a smaller gable in front of it, flush with one side of the large gable. The smaller gable uses the same eave height and the same pitch, so its outer slope continues the large gable's roof plane on that side (coplanar). Its ridge is therefore lower and off-center, toward the shared side, and dies into the large gable's roof. Example: a 24 ft wide gable with a 14 ft extension flush with its right side. This is a common roof feature and should be used in future builds.

Two wings already build it. Both are gables with the ridge along the depth. They use the same wall height, the same pitch, and the same overhang. The smaller wing starts further forward and is shallower, so its front stands ahead of the large gable and its ridge stops on the large roof. The fields are in `docs/spec-format.md`.

The shared side is one wall line, and the overhang on that side is the same length, so the outer eaves are one line.

- Flush on the right: both wings end at the same plan X (`x` + width). The right outer slopes are one plane.
- Flush on the left: both wings start at the same plan X (`x`). The left outer slopes are one plane.

The 24 ft example, flush on the right, is a large wing at x 15, z 10, 24 ft wide and 22 ft deep, and a small wing at x 25, z 6, 14 ft wide and 18 ft deep. Both have walls 24 ft, pitch 10, and overhang 1 ft. The same small wing flush on the left uses x 15 instead of 25.

The small ridge height is the shared eave height plus half the small width times the pitch. For that 14 ft wing it is 24 + 7 × 10/12 ft.

## Roof without walls

Proposed 2026-12-05. Awaiting Scott's confirmation.

A wing can be a roof with no walls. `walls` is false. The plan, the eave height, and the roof stay the same. The file contains that roof and no wall box. Openings are not allowed, because there is no wall to hold them.

Use this for a covered area. A shed or a flat lid can omit its walls. A hip or a gable without walls is not built.

The roof is a closed shell. The top is the roof plane. The soffit is that plane dropped 4 inches across the whole plan, not only under the overhang. The fascia closes the outer edge. There is no floor. The wing still needs an overhang, so the shell has thickness.

For a shed, the wing height is still the low side. The high side, where the roof meets the taller wall, is wing height plus the span times the pitch. The span is the full plan across the ridge.

**Porch roofs (2026-12-17).** `walls: false` is allowed on a hip, a shed, or a flat lid. That wing is a covered porch: the roof is built and the wall box is not. A gable without walls is still not built. A hip with no walls is only the hip roof at the wing height. In a file that names each wing, that roof is `roof_<name>` and there is no `wing_<name>` wall object.

A shed wing may set `slope` to `front`, `back`, `left`, or `right`. That name is the low eave. `front` is the −Z edge (minimum Z) and the roof rises toward +Z. `back` is +Z, `left` is −X, and `right` is +X. The low wall line is the wing height. The outer eave still drops by overhang × pitch. When `slope` is omitted, the shed keeps the existing default: the high edge is on the −X side when the ridge runs along the depth, and on the −Z side when the ridge runs along the width.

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

## Later

Not a rule. More complex roofs (intersecting wings, valleys, dormers) may need refining later.

## Orbit view colors and dimensions

Confirmed 2026-12-13. Scott cannot use a `.mtl` file in Structure Studios. Story colors and 3D dimension labels belong in the Orbit view. They are overlays on that view. They do not change the OBJ, the MTL, or the plan PNG.

Story colors, when the Orbit view has them on:

- Green is the ground floor, the 1st story.
- Yellow is the 2nd story.
- Orange is the 3rd story, and any story above the 3rd.

A wing is banded from its wall height. The bands are equal horizontal slices of that height.

- A wall at most 14 ft is one story. The whole wall is one color.
- A wall above 14 ft and at most 24 ft is two stories. The bottom half is the lower story. The top half is the next.
- A wall above 24 ft is three stories, in three equal bands.

A gable or other wall above the eave keeps the color of the top band. The roof keeps its own color.

The view reads `baseY` from the lowest point of that wing's walls. A base on the ground starts at the 1st story. A base above the ground, and at most 14 ft, starts at the 2nd story. A base above 14 ft starts at the 3rd story. An explicit story offset overrides the base. The offset counts stories above the ground floor: 0 is the 1st story, 1 is the 2nd, and 2 or more starts at the 3rd. The offset is not a field in the house file, and it is not in the OBJ.

Dimension labels, when the Orbit view has them on, show each wing's width, depth, and wall height beside that box. Whole feet are written `36'`. A length that needs inches is written `6'-8"`, the same inch rounding as the plan sheet. The labels are not in the OBJ.
