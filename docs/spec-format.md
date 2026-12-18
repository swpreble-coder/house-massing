# House spec, version 1

A house spec is the JSON file this page loads, saves, and reads from a link. Sizes are feet. The OBJ export is unchanged: centimeters (`feet × 30.48`), Y-up, the plan centered on the origin, and the base of the walls at Y = 0. Shape rules stay in `docs/shape-rules.md`.

## File

```json
{
  "version": 1,
  "wings": [],
  "parts": [],
  "chimneys": [],
  "decks": [],
  "stairs": []
}
```

`version` must be the number 1. If it is left out, the file is read as version 1. Any other version is rejected.

`wings` and `parts` are the house. At least one of them is required. `parts` are plan outlines (the 95 ft house). `chimneys`, `decks`, and `stairs` may be left out; a missing list means none.

Each wing, plan part, chimney, deck, and stair may include `estimated`: a list of its own field names. The page shows an estimated badge on those inputs. Leave `estimated` out when nothing was estimated.

Any of those objects may also include `note`, a short string. The page shows it and writes it back. It is not part of the mesh. This is how `samples/house_95x79.json` marks an estimated pitch.

Unknown fields are rejected. Numbers must be JSON numbers, not strings.

## Wing

| Field | Required | Default | Range |
| --- | --- | --- | --- |
| name | no | `main`, then `wing2`, `wing3`, … | 1–80 characters |
| x | no | 0 | −2000 to 2000 ft, from the left of the footprint |
| z | no | 0 | −2000 to 2000 ft, from the front of the footprint |
| width | yes | | greater than 0, at most 500 ft |
| depth | yes | | greater than 0, at most 500 ft |
| height | yes | | greater than 0, at most 200 ft. Wall height at the eave |
| roof | no | `gable` | `gable`, `hip`, `shed`, or `flat` |
| pitch | no | 6, or 0 when the roof is flat | 0 to 36, rise per 12 |
| ridge | no | `z` | `z` along the depth, or `x` along the width |
| overhang | no | 1 | 0 to 30 ft |
| openings | no | `[]` | see below |
| walls | no | true | `false` omits the wall box. Allowed when `roof` is `hip`, `shed`, or `flat` |
| slope | no | | Shed only. `front`, `back`, `left`, or `right`: the low eave. Omitted keeps the ridge default |

A wing keeps the standard 1 ft overhang when `overhang` is omitted.

`walls: false` is a covered porch. A hip, a shed, or a flat lid may omit its walls. A gable may not. Openings are not allowed on that wing, because there is no wall to hold them.

`slope` is read only when `roof` is `shed`. It names the low eave: `front` (−Z), `back` (+Z), `left` (−X), or `right` (+X). Leave it out and the shed keeps the ridge default: low on +X when the ridge runs along the depth, and low on +Z when the ridge runs along the width.

### Opening

An opening belongs to one wing. `kind` is `window` or `door`. `wall` is `front`, `back`, `left`, or `right`. `offset` is feet from the left corner as you stand outside the wall. `sill` is feet above the ground. `height` is the opening height. `units` is the width of each unit, left to right.

Offset and sill are 0 or more. Height and each unit width are greater than 0 and at most 80 ft. At most 12 units and 40 openings on a wing. An opening that does not sit inside its wall is left out of the OBJ, the same as a typed opening.

## Nested gable

A nested gable uses two wings and no extra fields. See `docs/shape-rules.md`. Both wings are `roof` `gable` with `ridge` `z`. They share `height`, `pitch`, and `overhang`. The smaller wing has a smaller `z` and a shorter `depth`, so it stands in front of the large gable. Its ridge is `height + (width / 2) × pitch / 12`.

The shared side is one wall line. The overhang on that side matches, so the outer slopes stay coplanar.

- Flush on the right: `x + width` is the same on both wings.
- Flush on the left: `x` is the same on both wings.

```json
{
  "version": 1,
  "wings": [
    {
      "name": "large",
      "x": 15,
      "z": 10,
      "width": 24,
      "depth": 22,
      "height": 24,
      "roof": "gable",
      "pitch": 10,
      "ridge": "z",
      "overhang": 1
    },
    {
      "name": "extension",
      "x": 25,
      "z": 6,
      "width": 14,
      "depth": 18,
      "height": 24,
      "roof": "gable",
      "pitch": 10,
      "ridge": "z",
      "overhang": 1
    }
  ]
}
```

That extension is flush with the right side. For the left side, set the small wing's `x` to 15 and leave its width at 14.

## Plan part

Used for a traced outline. `kind` is `ridge`, `shed`, or `apex`. `roof` is the eave outline, three or more `[x, z]` points, spec X then spec Y. `wall` is the wall outline inside it, or `[]` for a roof with no walls. `pitch` is required. Other heights default to 0. `gable` is `none`, `low`, `high`, or `both`. Points stay inside −2000 to 2000 ft, and heights are 0 to 200 ft. The page keeps the outline and does not edit the corners.

## Chimney

`width` and `depth` are required, greater than 0 and at most 40 ft. `x` and `z` default to 0. `rise` defaults to 3 ft above the highest roof under the chimney, and is at most 50 ft. `name` defaults to `1`, `2`, …

## Deck

`outline` (at least three `[x, z]` corners, in order) and `floor` (top of the slab, greater than 0 and at most 200 ft) are required. `posts` defaults to `square` (`round` or `none`). `post` defaults to 1 ft and `spacing` to 8 ft, both greater than 0 (`post` at most 10, `spacing` at most 80). `rails` defaults to none. A rail is the index of the outline edge it follows, starting at 0.

## Stairs

`width`, `from` (top), and `to` (bottom) are required. The flight has to step down, and the bottom is 0 or more. `x` and `z` default to 0. `dx` and `dz` default to `0` and `1` (down toward the rear). `rise` defaults to 7/12 ft and `tread` to 11/12 ft. `rails` defaults to false.

## Limits that apply to every list

At most 40 wings, plan parts, chimneys, decks, or stairs. A deck or plan outline has at most 64 corners. These limits reject a broken file; they are not a design target.

## Link

```
https://swpreble-coder.github.io/house-massing/#spec=<base64url>
```

The fragment is `#spec=` plus the UTF-8 JSON, encoded as standard base64url with no padding: `+` is `-`, `/` is `_`, and trailing `=` is removed. The JSON in the link has no extra whitespace. The hash is not part of the path, so the same fragment works on the GitHub Pages base `/house-massing/` and on a local dev server.

The page reads the hash on the first load and on every `hashchange`. A bad link shows the error and leaves the house that was already open. Reset removes `#spec=` from the address.

To build the link, stringify the spec, encode it, and append it:

```js
const json = JSON.stringify(spec);
const bytes = new TextEncoder().encode(json);
let binary = '';
for (const byte of bytes) binary += String.fromCharCode(byte);
const specHash = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
const url = 'https://swpreble-coder.github.io/house-massing/#spec=' + specHash;
```

## Example

Main is 36 ft by 28 ft, walls 10 ft, with a 6/12 gable along the depth. The garage attaches at the right wall: 22 ft by 24 ft, walls 9 ft, with a 6/12 gable along the width. Wall height on Main and the garage pitch are estimates.

```json
{
  "version": 1,
  "wings": [
    {
      "name": "Main",
      "x": 0,
      "z": 0,
      "width": 36,
      "depth": 28,
      "height": 10,
      "roof": "gable",
      "pitch": 6,
      "ridge": "z",
      "overhang": 1,
      "openings": [
        { "kind": "door", "wall": "front", "offset": 16, "sill": 0, "height": 7, "units": [3] },
        { "kind": "window", "wall": "front", "offset": 4, "sill": 3, "height": 4, "units": [5] }
      ],
      "estimated": ["height"]
    },
    {
      "name": "Garage",
      "x": 36,
      "z": 2,
      "width": 22,
      "depth": 24,
      "height": 9,
      "roof": "gable",
      "pitch": 6,
      "ridge": "x",
      "overhang": 1,
      "openings": [
        { "kind": "door", "wall": "front", "offset": 2, "sill": 0, "height": 7, "units": [16] }
      ],
      "estimated": ["pitch"]
    }
  ]
}
```
