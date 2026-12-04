# House massing

A one-page tool that turns foot measurements into a house and downloads an OBJ for Structure Studios.

You type the width, depth, and wall height in feet, or you scale a photo and trace them. The roof is a gable, hip, shed, or flat lid. Pitch is rise per 12, the ridge runs along the width or the depth, and the overhang starts at 1 ft. Windows and doors are rectangles on a wall. You can trace them or type them. A house can include more wings, a chimney, and decks. The preview updates as you edit. The file is centimeters (1 foot = 30.48 cm) and Y-up. Photos stay in the browser.

Add a front or side photo. Drag a line over something of known size and enter that length in feet, including feet and inches such as 6'8". Then drag lines for the width, the wall height, the depth, the eave, or the ridge. Drag a rectangle for a window or a door and assign the wall. Head-on photos are the most accurate. The page does not correct perspective.

The wall height is the eave height where the roof meets the wall. The roof plane runs out past that line by the overhang and drops by overhang times the pitch. Shape rules, including the rules still waiting on Scott, are in `docs/shape-rules.md`.

## Run locally

```sh
npm install
npm run dev
```

Open the URL Vite prints.

## Tests

```sh
npm test
npm run test:e2e
```

Regenerate the samples and the preview images:

```sh
npm run samples
npm run preview
```

## Samples

`samples/box_30x100x12.obj` is the bare wall box: 30 ft wide, 100 ft deep, 12 ft high.

`samples/house_30x100x12_gable.obj` is the same walls with a 6/12 gable along the depth, a 1 ft overhang, a front door, a front window, and a window on the right wall. Overall it is 32 ft × 19.5 ft × 102 ft.

`samples/house_85x57_multiwing.obj` is a typed starting model for an 85 ft by 57 ft house with four wings, a chimney, and three decks. The numbers are in `samples/house_85x57_multiwing.json`. `npm run samples` writes the OBJ again. Previews of that file are in `samples/previews/`.
