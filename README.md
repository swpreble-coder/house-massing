# House massing

A one-page tool that turns foot measurements into a house and downloads an OBJ for Structure Studios.

You type the width, depth, and wall height in feet, or you scale a photo and trace them. The roof is a gable, hip, shed, or flat lid. Pitch is rise per 12, the ridge runs along the width or the depth, and the overhang starts at 1 ft. A window or a door is a group of one or more units that share a sill and a head and sit side by side. You can trace one unit or type a group. A house can include more wings, a chimney, decks with any outline, and stairs. The preview updates as you edit. The file is centimeters (1 foot = 30.48 cm) and Y-up. Photos stay in the browser.

Add a front or side photo. Drag a line over something of known size and enter that length in feet, including feet and inches such as 6'8". Then drag lines for the width, the wall height, the depth, the eave, or the ridge. Drag a rectangle for a window or a door and assign the wall. Head-on photos are the most accurate. The page does not correct perspective.

The wall height is the eave height where the roof meets the wall. The roof plane runs out past that line by the overhang and drops by overhang times the pitch. Shape rules, including the rules still waiting on Scott, are in `docs/shape-rules.md`.

## Run locally

```sh
npm install
npm run dev
```

Open the URL Vite prints.

## Hosting on GitHub Pages

One-time setup: in the repo, open Settings > Pages and set Source to GitHub Actions. A push to `main` then publishes the site.

Pages on a private repo requires a paid GitHub plan. The published site is publicly reachable by URL: https://swpreble-coder.github.io/house-massing/

A link can open a house directly. The fragment is `#spec=` plus the version 1 JSON in URL-safe base64, with no padding. Import, export, and reset are on the left. Edit a part, then click Refresh Model before downloading. The format, the limits, and a copyable example are in `docs/spec-format.md`.

## Tests

```sh
npm test
npm run test:e2e
```

Regenerate the samples and the preview images:

```sh
npm run samples
npm run preview
npm run plan -- samples/house_95x79.json
```

`npm run plan` writes a top-down plan PNG beside the house file. The page download includes that PNG with the OBJ.

## Samples

`samples/box_30x100x12.obj` is the bare wall box: 30 ft wide, 100 ft deep, 12 ft high.

`samples/house_30x100x12_gable.obj` is the same walls with a 6/12 gable along the depth, a 1 ft overhang, a front door, a front window, and a window on the right wall. Overall it is 32 ft × 19.5 ft × 102 ft.

`samples/house_85x57_multiwing.obj` is a typed starting model for an 85 ft by 57 ft house with four wings, a chimney, decks, and stairs. The numbers are in `samples/house_85x57_multiwing.json`. `npm run samples` writes the OBJ again. Previews of that file, including a top view, are in `samples/previews/`.

`samples/house_95x79.obj` is a 95 ft by 79 ft house, walls and roofs only. The numbers are in `samples/house_95x79.json`. Spec X points left and spec Y points to the front. The rear porch is a shed with no walls. Previews are in `samples/previews/`.

## Check a photo

Open the page with `?house=95` to preview `samples/house_95x79.json`. Load a photo on the view. It stays in this browser and is not uploaded. Photos are gitignored (`photos/`, `*.jpg`, `*.jpeg`, `*.png`, `*.heic`), except the sample previews. A synthetic photo is a render of the model, not a picture of the house.

**Model point** snaps to a corner. **Photo point** marks that corner on the photo. Five pairs enable **Solve**, which fits the camera and shows the mean error in pixels. The sliders nudge eye X, Y, Z, yaw, pitch, roll, and FOV. **Height** reports the height a photo click implies on the vertical line through the selected corner, and the pitch when the last two clicks are a peak and an eave of one part. **Synthetic photo** renders the model from a known camera and solves that picture. **Orbit** returns to the free view.

A corner name is the part, the role, and an index:

- `main_2story.eave.0` is a roof corner, at the roof surface
- `main_2story.wall.0` is a wall corner, at the wall height
- `main_2story.ridge.0` is a ridge end
- `left_wing_front_gable.peak.high` is a gable peak (`peak.low` is the other end)
- `left_bay_polygon.peak` is an apex

```sh
npm run keypoints -- --house samples/house_95x79.json
npm run match -- --house samples/house_95x79.json --photo photo.png --points points.json --out overlay.png --fov 40
```

`points.json` is a list. `model` is a corner name, or `[x, y, z]` in feet in the export frame. `photo` is `[px, py]` with y downward.

```json
[
  { "model": "main_2story.eave.0", "photo": [180, 410] },
  { "model": [1.2, 20, -8.4], "photo": [460, 390] }
]
```

`--fov` locks the vertical field of view in degrees. The match command prints the camera, the mean error, each pair's error in pixels, and every corner with its pixel.
