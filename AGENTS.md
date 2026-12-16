# Working on Hive Map

Hive Map is an interactive 3D map of the flat Earth and neighboring worlds beyond the ice walls. Keep the project description consistent across the site, translations and README. Ask the maintainer before changing the project’s framing or adding editorial commentary. Explain any concerns about an asset and get approval before replacing, regenerating or removing it as a precaution.

## Run locally

From the repository root, serve the app over HTTP. No build or package installation is required.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory app
```

Open [the local map](http://127.0.0.1:8080/). Relative URLs are resolved from `app/`. Some weather, address and city features use external services.

## Make changes

- Start with `app/index.html` for markup and script order, `app/style.css` for layout and `app/app.js` for startup and input handling. The deferred scripts share a scope, so load dependencies before their callers.
- Keep the WebGL renderer and the 2D fallback usable. Preserve offline behavior when changing network requests.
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

For visual changes, inspect the affected views on desktop and mobile. Test keyboard and touch controls, zoom and transitions between views. Check the browser console for loading or shader errors. Keep screenshots, logs and local test output outside the repository.

## Find the right module

| Area | Start with |
| --- | --- |
| Coordinate transforms and projection | `projection.js`, `scene.js`, `flight.js` |
| Ice walls and cell layout | `hive.js`, `glacier.js`, `cavern.js` |
| Detail levels and rendering | `arctic.js`, `pyramid.js`, `surface.js`, `shader.js`, `antialias.js`, `fallback.js` |
| City search, decoding and geometry | `city-ui.js`, `city-worker.js`, `city-decode.js`, `city-mesh.js` |
| Weather and time | `meteorology.js`, `forecast.js`, `local-weather.js`, `sky.js` |
| Observation, telescope and clock | `observer.js`, `observer-math.js`, `starlight.js`, `telescope.js`, `orloj.js` |
| Settings, languages and project links | `app.js`, `i18n.js`, `translations.js`, `about.js` |

Paths in the table are relative to `app/`. Some functions are serialized into workers with no access to the page. Keep them self-contained. Avoid heavy work in the animation loop and release graphics resources when changing views.

## Translations and links

Use English for new UI messages. Wrap dynamic strings in `tr()` and add a row in `translations.js` in the order documented there. Static markup is translated at startup. Keep user input and network responses out of HTML templates. Country labels come from the browser’s regional names.

Test `?lang=uk`, `?lang=ru` and `?lang=en` as well as long translations. Check direct links such as `#about`, `#hive`, `#country-UKR`, `#city-prague`, `#ground`, `#stars` and `#orloj`. Use `?canvas=1` to test the fallback. Preserve hashes when changing language.

## Data and releases

- Use the checked-in tiles for normal development. Running `python3 -B app/source/build.py` from the root validates tile dimensions, refreshes derived assets and writes the optional single-file edition. It requires Node.js and Pillow.
- The C++ terrain generators are separate from the web build. They need external source rasters and intermediate files. Work in a scratch directory with enough disk space. Compare regenerated results before replacing tracked tiles.
- Run the relevant `app/source/*-check.cjs` scripts with Node. The image checks use libwebp and libjpeg command-line tools. The city network check uses external services. Keep screenshots, logs and benchmark output outside the source tree.
- For a fork, review the project links, funding configuration and author’s note before publishing. Do not copy personal appeals into an unrelated project. Never commit credentials, private keys or deployment configuration.
