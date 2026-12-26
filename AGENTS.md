# Working on Hive Map

Hive Map is an interactive 3D map of the flat Earth and neighboring worlds beyond the ice walls. Keep the project description consistent across the site, translations and README. Ask the maintainer before changing the project’s framing or adding editorial commentary. Explain any concerns about an asset and get approval before replacing, regenerating or removing it as a precaution.

## Run locally

From the repository root, serve the app over HTTP. No build or package installation is required.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory app
```

Open [the local map](http://127.0.0.1:8080/). Serve both texture sets from this origin. The web app can request city tiles and global NOAA forecasts from the documented providers. Respect the separate user switches, rate limits and fallbacks. Keep search text, precise coordinates and credentials out of these requests. The portable bundle must work without any external data requests.

## Make changes

- Start with `app/index.html` for markup and script order, `app/style.css` for layout and `app/app.js` for startup and input handling. The deferred scripts share a scope, so load dependencies before their callers.
- Normal, sync and Canvas presentation share one Three.js scene and flight pose. Ground, sky and telescope use the street camera. Preserve its transitions, restore the observing site when the telescope closes and test recovery after WebGL 2 context loss. Keep the CPU fallback.
- `shader.js` owns the renderer, shared geometry and material lifecycle. Keep direct access to r187 program handles and multi-draw ranges isolated here. The shaders use fixed sampler slots and reconstruct the camera from the flight pose. Rebuild `vendor/three.js` only when changing the pinned dependencies or `source/three-entry.mjs`. Install `three@0.187.0` and `esbuild@0.25.12` in a temporary directory, set `NODE_PATH` to its `node_modules`, then run `node app/source/bundle-three.cjs`.
- Keep the overview in sync with the zero-relief range of the flight camera. Check all terrain variants with `node app/source/shader-check.cjs` and compare cold startup, first descent and settled views separately.
- Use [Sculta](https://github.com/wrong-nebula/sculta) for new solid models. Keep it outside the browser bundle and avoid Blender and its bridges. Check existing geometry with `python3 -B app/source/city-models.py` and `python3 -B app/source/orloj-model.py` (Python 3.10+). Add `--obj DIR` to export Z-up meshes in metres for `sculta inspect --no-yup DIR/luminaire.obj`. The rooftop has open bases and the tower includes surface details. Reserve `--write` for approved mesh updates.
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
node app/source/local-weather-check.cjs
node app/source/city-network-check.cjs
node app/source/city-catalog-check.cjs
node app/source/city-coast-check.cjs
node app/source/city-plan-check.cjs
node app/source/city-import-check.cjs
node app/source/cinematic.cjs --check
node app/source/city-mesh-check.cjs
node app/source/city-relief-check.cjs
```

For visual changes, run `node app/source/layout-check.cjs` with Playwright for toolbar bounds in all eight languages. Test the affected views on desktop and mobile with keyboard and touch. Watch the actual flight live or review a short recording directly. Use individual frames for diagnosis. Check for loading and shader errors. Keep recordings, screenshots and logs outside the repository.

With Playwright and WebGL 2, run `node app/source/renderer-check.cjs` for mobile parity and context loss. Run `node app/source/flight-profile.cjs` for Prague, `--tour` for the Kyiv, hive and pole circuit or `--movement` for pans, turns, zoom, reversal and settling. Use `--gestures` for mouse and touch or `--touch` for 391 × 802 portrait gestures including two-finger tilt. Use `--pan` for district seam crossings and a shallow terrain drag, or `--pan --touch` for the same route with one finger. Add `--short` for a subset (960 × 540 on desktop). Check arbitrary viewpoints, tile boundaries, stops and transitions on every layer. Compare startup, frame intervals, resolution and tracked memory on the same GPU. Rates measure submissions. Use `CHROME` for a local browser and `HIVE_TOUR_VIDEO=1` with `--tour` for a separate recording in system temp.

## Find the right module

| Area | Start with |
| --- | --- |
| Coordinate transforms and projection | `projection.js`, `scene.js`, `flight.js` |
| Ice walls and cell layout | `hive.js`, `glacier.js`, `cavern.js` |
| Detail levels and rendering | `arctic.js`, `pyramid.js`, `surface.js`, `shader.js`, `antialias.js`, `fallback.js` |
| City search, contours and coast mask | `city-ui.js`, `city-catalog.js`, `cities.js`, `city-coast.js` |
| City generation, geometry and rendering | `city-worker.js`, `city-decode.js`, `city-mesh.js`, `city-draw.js`, `street-props.js` |
| Sea state, coasts and vessels | `ocean.js`, `waves.js`, `shore.js`, `marine.js`, `vessels.js` |
| Weather and time | `meteorology.js`, `forecast.js`, `sky.js` |
| Observation, telescope and clock | `observer.js`, `observer-math.js`, `starlight.js`, `telescope.js`, `orloj.js`, `orloj-tower.js` |
| Settings, languages and project links | `app.js`, `i18n.js`, `translations.js`, `about.js` |

Paths in the table are relative to `app/`. Some functions are serialized into workers with no access to the page. Keep them self-contained. Avoid heavy work in the animation loop and release graphics resources when changing views.

## Translations and links

Use English for new UI messages. Wrap dynamic strings in `tr()` and add a row in `translations.js` in the order documented there. Static markup is translated at startup. Keep user input and catalog values out of HTML templates. Country labels come from the browser’s regional names.

Test `?lang=uk`, `?lang=ru` and `?lang=en` as well as long translations. Check direct links such as `#about`, `#hive`, `#country-UKR`, `#city-prague`, `#ground`, `#stars` and `#orloj`. Use `?canvas=1` for Canvas presentation of the GPU scene. Disable WebGL 2 to test CPU fallback. Preserve hashes when changing language.

## Surface assets

Keep new trials outside the checkout. The original source is the default. Use `?surface=generated` for the installed alternative and `?surface=original` for the reference. Keep shared tiles byte-identical and update the manifest in `resources.js` when revising either set. Run `python3 -B app/source/surfaces.py DIR --full` and `python3 -B app/source/surfaces-check.py DIR`. See `landscape.py` and `nightlights.py` for geographical inputs. Verify land-mask equality and show the rendered ice, sand and snow before replacing any shipped images. For a filmed comparison, `MAP_PREVIEW` may point to a separate root with a matching `terrain/` tree. It only overrides present files. A partial set still uses installed detail at other levels.

`surfaceFiles` in `resources.js` is the shared manifest for the web loader and offline packer. Both renderers use the same source pixels, including NASA-derived textures credited in the README. Resolution, shading and perspective vary by view.

| Files under `app/` | Purpose |
| --- | --- |
| `terrain/base/bays.webp` and `terrain/ring/` | Overview and detailed outer lands. Use the same cell transform and blend limits in `hive.js` for Canvas and WebGL, including loading frames. |
| `terrain/base/day.jpg`, `land.png`, `lights.jpg`, `*-gpu.png` | Day color, land mask, night lights, elevation, ice and Moon. The GPU suffix also applies to files shared with Canvas. |
| Numbered folders under `terrain/` and `terrain/height/` | Projected map tiles and numeric terrain heights. `arctic.js` defines the resident and streamed levels. |
| `terrain/hive.webp`, `basin.webp`, `relief.webp`, `ledge.jpg` | Neighboring cells, basin heights, outer relief and cliffs. |
| `terrain/base/materials.jpg` and `ground*.webp` | Reusable detail textures and ground relief. |
| `terrain/base/weather.grib2` | Saved NOAA GFS grid for fallback. Use `simulatedWeather` when no saved or online grid applies. Ground and streets sample the shared field via `meteo.cloudAt`. |
| `source/inputs/` | Generator inputs only. Never display them directly or bundle them as extra surface textures. |

## City catalog

Pack adjacent WGS84 extracts of one survey with `python3 -B app/source/city-import.py INPUT... --source NAME --version DATE --license TERMS --output DIR`. Optional flags include `--streets ROADS`, inclusive z14 `--tile-range X0 Y0 X1 Y1` and `--nyc` for NYC OTI. Inspect separately before installing to `app/terrain/city`. Keep source, date and redistribution terms with each pack and in the README. Missing heights use floor estimates or the runtime fallback. Test edges, inner rings and the boundary with generated blocks.

Load the tiny tile registry in `city-packs.js` first and the full `city-data.js` index on demand. Use the checked-in catalog for normal builds. To refresh it, save [GeoNames cities1000](https://download.geonames.org/export/dump/cities1000.zip) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and [Natural Earth urban areas](https://naciscdn.org/naturalearth/10m/cultural/ne_10m_urban_areas.zip) (public domain) outside the repository. Set `INPUTS` to that directory. From the repository root, this command replaces the catalog and inventories the city tiles beside it.

```sh
python3 -B app/source/city-catalog.py "$INPUTS/cities1000.zip" "$INPUTS/ne_10m_urban_areas.zip" app/city-data.js
node app/source/city-water.cjs "$INPUTS/shortbread-z9" app/water-data.js
```

Use uncompressed `x-y.pbf` Shortbread tiles in a 3×3 window at zoom 9 around each `CityGeo.samples` location for regional water. Update the README counts and credits. Keep mapped extents solid and population estimates dashed. Use `CityGeo.outline` for both display and generation. Preserve measured tiles and stable lot IDs across tile seams. The separate `city-coast.py` generator packs the pinned Natural Earth land and lake masks into `app/channel-data.js`.

## Data and releases

- Write commits, pull requests, reviews, replies and repository documentation in English. Keep the localized interface in its target languages.
- A deployment request includes a pull request, passing checks and an AI review of every commit in the pull request and the full diff against its base. Include all follow-up commits. Address and reply to every finding and resolve the threads. Before merging, verify coverage of the entire commit list and a clean review of the full diff at the current PR head. Then merge, verify the main build, retain a rollback and check the deployed site.
- Use the checked-in tiles for normal development. Running `python3 -B app/source/build.py` from the root validates tiles, writes ignored helpers for local file access and packages `HiveMap.html`. It requires Node.js and Python 3. Only the optional `--refresh-textures` flag needs Pillow and overwrites the ice, elevation and Moon derivatives.
- The C++ terrain generators are separate from the web build. They need external source rasters and intermediate files. Work in a scratch directory with enough disk space. Compare regenerated results before replacing tracked tiles.
- Image checks use libwebp and libjpeg command-line tools. The city network check uses synthetic traffic. Test missing layers, transport failures, provider cooldowns and switching off during a request. Keep screenshots, logs and benchmark output outside the source tree.
- For a fork, review the project links, funding configuration and author’s note before publishing. Do not copy personal appeals into an unrelated project. Never commit credentials, private keys or deployment configuration.
