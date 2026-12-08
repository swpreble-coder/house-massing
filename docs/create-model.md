# Create Model

How traced lines become parts. The shape of each part is still `docs/shape-rules.md`. This file does not change those rules.

Scott draws on photos. **Create Model** reads those drawings once and fills the part list. **Refresh Model** reads the part list and rebuilds the file. It does not read the photos again.

## What a trace is

Each photo has one scale line. Lengths on that photo use that scale, in feet per pixel. A photo with no scale is skipped.

Each other line or rectangle has two tags:

- What it measures: width, depth, wall height, eave height, ridge height, window, or door.
- Which part it belongs to. The name starts as Main. A blank name is Main. `Garage` and `garage` are the same part. The first spelling is the one that shows.

A window or a door also has a wall: front, back, left, or right. If the wall is missing, the wall is front.

## Parts

Create Model makes one wing per part name. Main is first. The others follow the order of their first trace.

Width traces are averaged. Depth traces are averaged. Wall height and eave height are the same measurement, and those traces are averaged together. The average is the arithmetic mean.

A window or a door is its own opening. Create Model does not average openings.

There is no trace for plan position. Main is placed at from left 0 and from front 0. The next part is placed to the right of the previous part, using that part's width. From front stays 0. Both offsets are marked `default, not measured`.

## Pitch

The roof starts as a gable. The ridge runs along the depth. The overhang is 1 ft.

A ridge trace is the ridge height from the patio grade. The run is half the width, which is the span across a gable ridge that runs along the depth. Pitch is 12 times (ridge height minus wall height) divided by the run. That is the rule in `docs/shape-rules.md`.

Pitch is measured only when that calculation can slope upward. Otherwise the pitch stays 6 and is marked `default, not measured`.

Create Model does not guess hip, shed, or flat. Change the roof in the part list, then click Refresh Model. Refresh Model keeps the pitch number in the field. It does not recalculate it.

## Defaults

A missing width is 30 ft. A missing depth is 100 ft. A missing wall height is 12 ft. These are the box defaults in `src/geometry/box.ts`. A missing overhang is 1 ft. A missing roof is gable, and a missing ridge direction is along the depth.

Each of those fields is marked `default, not measured` until Scott edits it.

A part that has only a window still gets those defaults.

## Openings

A rectangle's width is its horizontal side. Its height is its vertical side. A line used as a window or a door uses its length for both.

Offset and sill need a corner on the same photo and the same part. The corner is a width line on the front or back, or a depth line on the left or right, plus a wall-height or eave line. Offset is measured from the left end of that line. Sill is measured from the bottom of the height line. Image y grows downward.

If that corner is missing, offset and sill are 0 and are marked `default, not measured`. A door's sill is 0 either way.

## Buttons

Create Model replaces the wings with the result above. Chimneys, decks, and stairs that were added by hand stay.

Refresh Model builds the house from the numbers in the part list, including those chimneys, decks, and stairs.

Add and Remove change the list. They do not rebuild the house until Refresh Model.

Photos stay in the browser. Create Model does not upload them.
