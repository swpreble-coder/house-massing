# House massing

A one-page tool that turns foot measurements into a solid box and downloads an OBJ for Structure Studios.

You type width, depth, and height in feet, or you scale a photo and trace those lengths. The file is centimeters (1 foot = 30.48 cm) and Y-up. Photos stay in the browser.

Add a front or side photo. Drag a line over something of known size and enter that length in feet, including feet and inches such as 6'8". Then drag a line for the width, the wall height, or the depth and assign it. Head-on photos are the most accurate. The page does not correct perspective. Eave, ridge, window, and door can be tagged on a line for the next build. This download is still the box.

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

Regenerate the sample and the preview image:

```sh
npm run samples
npm run preview
```

## Sample

`samples/box_30x100x12.obj` and `samples/box_30x100x12.mtl` are the default house: 30 ft wide, 100 ft deep, 12 ft high. In the file that is 914.4 × 365.76 × 3048 cm along X, Y, Z.

Shape rules, including the confirmed Structure Studios import settings, are in `docs/shape-rules.md`.
