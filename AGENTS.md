# Working on Hive Map

Hive Map is an interactive 3D map of the flat Earth and neighboring worlds beyond the ice walls. Keep the project description consistent across the site, translations and README. Ask the maintainer before changing the project’s framing or adding editorial commentary. Explain any concerns about an asset and get approval before replacing, regenerating or removing it as a precaution.

## Run locally

From the repository root, serve the app over HTTP. No build or package installation is required.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory app
```

Open [the local map](http://127.0.0.1:8080/). Relative URLs are resolved from `app/`. Only global cloud updates may contact external services by default. Keep city loading opt-in and submit online address queries only on explicit request. Location changes must never trigger point-weather requests.

## Make changes

- Start with `app/index.html` for markup and script order, `app/style.css` for layout and `app/app.js` for startup and input handling. The deferred scripts share a scope, so load dependencies before their callers.
- Use one Three.js scene pipeline for normal, sync and Canvas presentation. Keep the CPU fallback for missing or lost WebGL 2 contexts. Preserve offline behavior.
- `shader.js` owns the renderer, shared geometry and material lifecycle. Keep direct access to r187 program handles and multi-draw ranges isolated here. The shaders use fixed sampler slots and reconstruct the camera from the flight pose. Rebuild `vendor/three.js` only when changing the pinned dependencies or `source/three-entry.mjs`. Install `three@0.187.0` and `esbuild@0.25.12` in a temporary directory, set `NODE_PATH` to its `node_modules`, then run `node app/source/bundle-three.cjs`.
- Update localized labels, tooltips and accessible names together. Check that long translations fit on narrow screens.
- `app/source/` contains checks and data generators. Inspect a generator before running it, since it may overwrite files in `app/terrain/`. Preserve data attribution and third-party notices when changing assets or vendored code.

## Verify

Run the relevant checks from the repository root with Node.js. These checks work offline without a browser or GPU.

```sh
node app/source/antialias-check.cjs
node app/source/ground-check.cjs
node app/source/hive-camera-check.cjs
node app/source/observer-check.cjs
node app/source/orloj-check.cjs
node app/source/weather-check.cjs
```

For visual changes, test the affected views on desktop and mobile with keyboard and touch. Watch the actual flight live or review a short recording directly. Use individual frames for diagnosis. Check for loading and shader errors. Keep recordings, screenshots and logs outside the repository.

With Playwright and WebGL 2, run `node app/source/renderer-check.cjs` for mobile presentation parity and context loss. Run `node app/source/flight-profile.cjs` for the fixed offline descent to a Prague street at 1280 × 720. Add `--tour` for the two-way Kyiv, hive and pole flight with day and night checkpoints. Set `HIVE_TOUR_VIDEO=1` for a separate visual pass, with output in the system temp directory. Set `CHROME` to a local Chromium executable if needed. Compare startup, frame intervals, internal resolution and tracked texture and mesh memory on the same GPU. The rate measures renderer submissions during motion.

## Find the right module

| Area | Start with |
| --- | --- |
| Coordinate transforms and projection | `projection.js`, `scene.js`, `flight.js` |
| Ice walls and cell layout | `hive.js`, `glacier.js`, `cavern.js` |
| Detail levels and rendering | `arctic.js`, `pyramid.js`, `surface.js`, `shader.js`, `antialias.js`, `fallback.js` |
| City search, decoding and geometry | `city-ui.js`, `city-worker.js`, `city-decode.js`, `city-mesh.js` |
| Weather and time | `meteorology.js`, `forecast.js`, `sky.js` |
| Observation, telescope and clock | `observer.js`, `observer-math.js`, `starlight.js`, `telescope.js`, `orloj.js` |
| Settings, languages and project links | `app.js`, `i18n.js`, `translations.js`, `about.js` |

Paths in the table are relative to `app/`. Some functions are serialized into workers with no access to the page. Keep them self-contained. Avoid heavy work in the animation loop and release graphics resources when changing views.

## Translations and links

Use English for new UI messages. Wrap dynamic strings in `tr()` and add a row in `translations.js` in the order documented there. Static markup is translated at startup. Keep user input and network responses out of HTML templates. Country labels come from the browser’s regional names.

Test `?lang=uk`, `?lang=ru` and `?lang=en` as well as long translations. Check direct links such as `#about`, `#hive`, `#country-UKR`, `#city-prague`, `#ground`, `#stars` and `#orloj`. Use `?canvas=1` for Canvas presentation of the GPU scene. Disable WebGL 2 to test CPU fallback. Preserve hashes when changing language.

## Surface assets

`surfaceFiles` in `resources.js` is the shared manifest for the web loader and offline packer. Both renderers use the same source pixels. Resolution, shading and perspective vary by view.

| Files under `app/` | Purpose |
| --- | --- |
| `terrain/base/bays.webp` and `terrain/ring/` | Overview and detailed outer lands. Use the same cell transform and blend limits in `hive.js` for Canvas and WebGL, including loading frames. |
| `terrain/base/day.jpg`, `land.png`, `lights.jpg`, `*-gpu.png` | Day color, land mask, night lights, elevation, ice and Moon. The GPU suffix also applies to files shared with Canvas. |
| Numbered folders under `terrain/` and `terrain/height/` | Projected map tiles and numeric terrain heights. `arctic.js` defines the resident and streamed levels. |
| `terrain/hive.webp`, `basin.webp`, `relief.webp`, `ledge.jpg` | Neighboring cells, basin heights, outer relief and cliffs. |
| `terrain/base/materials.jpg` and `ground*.webp` | Reusable detail textures and ground relief. |
| `terrain/base/observed.jpg` and `weather.grib2` | Saved cloud mask and forecast. Sample them through `meteo.cloudAt` for local conditions. |
| `source/inputs/` | Generator inputs only. Never display them directly or bundle them as extra surface textures. |

## Data and releases

- Write commits, pull requests, reviews, replies and repository documentation in English. Keep the localized interface in its target languages.
- A deployment request includes a pull request, passing checks and an AI review of the latest commit. Address and reply to every finding, resolve the threads and obtain a clean review after any fixes. Only then merge, verify the main build, retain a rollback and check the deployed site.
- Use the checked-in tiles for normal development. Running `python3 -B app/source/build.py` from the root validates tiles, writes ignored helpers for local file access and packages `HiveMap.html`. It requires Node.js and Python 3. Only the optional `--refresh-textures` flag needs Pillow and overwrites the ice, elevation and Moon derivatives.
- The C++ terrain generators are separate from the web build. They need external source rasters and intermediate files. Work in a scratch directory with enough disk space. Compare regenerated results before replacing tracked tiles.
- Run the relevant `app/source/*-check.cjs` scripts with Node. The image checks use libwebp and libjpeg command-line tools. The city network check uses external services. Keep screenshots, logs and benchmark output outside the source tree.
- For a fork, review the project links, funding configuration and author’s note before publishing. Do not copy personal appeals into an unrelated project. Never commit credentials, private keys or deployment configuration.
