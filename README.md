<div align="center">
  <img src="app/logo.svg" width="108" height="108" alt="A sun above a map inside a glass dome and a hexagonal ice wall">
  <h1>Hive Map</h1>
  <p><strong>Honeycomb Earth Map</strong></p>
  <p>Explore the flat Earth and neighboring worlds beyond the ice walls on an interactive 3D map.<br>Watch day turn to night, track the weather and explore the night sky.</p>
  <p><a href="https://hivemap.coderseed.win/"><strong>Open the map</strong></a> · <a href="https://hivemap.coderseed.win/#hive">Visit the hive</a> · <a href="#run-locally">Run locally</a> · <a href="#support-the-author">Support the author</a></p>
</div>

## A world under glass

Start above the polar map. Tilt the camera toward the horizon, then zoom out to see 37 neighboring cells sharing the same ice walls. Each cell has its own landscape and sky. Return to the center to explore cities or set the clock for a different season.

Hive Map combines historical cartography with locally stored imagery, street data and astronomical calculations. In 3D, the same camera takes you from the overview to a street, turns toward the sky and tracks a star through the telescope.

| Try this | What to look for |
| --- | --- |
| [Beyond the ice](https://hivemap.coderseed.win/#outer) | Find the two outer rings and move between 18 destinations. |
| [The Arctic](https://hivemap.coderseed.win/#north) | Explore the four lands around the pole. |
| [Street level](https://hivemap.coderseed.win/#city-prague) | Descend among the buildings of Prague. Nearby terrain and façades are reconstructions. |
| [Ground view](https://hivemap.coderseed.win/#ground) | Change the observation point and follow the Sun and Moon across the sky. |
| [The telescope](https://hivemap.coderseed.win/#stars) | Select a star and adjust magnification. Drag to stop tracking and look around. For stars near or below the horizon, the camera flies to another viewing point. Close the telescope to return. |
| [Prague Orloj](https://hivemap.coderseed.win/#orloj) | Fly to the south face of Prague’s Old Town Hall. Advance time to watch the astronomical dial move and compare its historical mechanisms with calculated sky positions. |

### Controls and languages

The map uses the same controls at every zoom level.

- **Touch** — Drag with one finger to pan. Pinch to zoom, twist two fingers to rotate, or slide both up or down to tilt.
- **Mouse** — Drag with the left button to pan and scroll to zoom. Drag with the right button or hold **Shift** while dragging to rotate and tilt.
- **Keyboard** — Use **W, A, S, D** to move, the arrow keys to rotate and tilt, and **+** and **−** to zoom. Press **Space** to play or pause time, **G** for ground view, **T** for the telescope and **R** to reset the camera.
- **Camera tours** — Select the play icon beside the camera to loop through the hive, fly under the dome or visit the Alps and the Himalayas. Drag or zoom to take over the camera at its current position. Tap the map or press **Esc** to return to the previous view.
- **Hide controls** — Press **H** or select **Hide controls** in Camera tours. Tap the map or press **H** again to show the controls.
- **Snapshots** — The camera button fixes the view and simulation time when you press it. The map waits for visible detail, then renders a PNG at the original aspect ratio. The long edge can reach 3840 pixels, or 2560 in compact mode and on devices with limited memory. The image includes the HIVEMAP logo and stores data credits in its metadata.

Tap or click the water while time is running to send ripples across the surface. The **Wave intensity** and **Wave crest foam** controls work in both editions. In WebGL, nearby seas and urban waterways share two wave bands computed locally with a single inverse FFT. The renderer traces the surface of the swell, adds wind ripples and lights steep crests. The waves are smaller on rivers and in shallow water. At a distance, individual highlights blend into a broader reflection. The lightweight 2D view uses a simpler wave model.

In WebGL, the renderer samples two precomputed shallow-water profiles for sandy and rocky coasts. Each profile solves the one-dimensional Saint-Venant equations for depth and flow. When a marine crest breaks, the lip carries its forward speed and falls under gravity. Tracing the folded surface reveals the hollow under the lip. This is a local approximation of breaking surf. It does not simulate three-dimensional currents across an entire ocean.

The surf runs up gently sloping sand, drains away and leaves a wet band. On steep shores the same incoming crest produces a shorter splash. Breakers also follow exposed ice edges inside the Hive. In cities, mapped ponds, pools and fountains are sheltered from wind waves. A lake or unclassified water polygon entirely inside one tile and no more than 85 metres across is also treated as sheltered. River channels keep a small ripple. Wave heights and timing are simulated, independent of local tide and buoy measurements.

City surfaces use mapped material tags where available. Flat roofs without a known finish use a stable choice of membrane, gravel or metal. The renderer distinguishes paved paths from natural banks and shallow beds, so a light surface alone no longer produces a paving pattern.

In 3D, boats follow simulated routes and leave wakes. Samples of the same wave surface set the height, pitch and roll of each hull. In cities, a launch needs a clear stretch of water away from roads, bridges and buildings. No live vessel data is requested.

To see a launch pass a passenger ship, append `#view=20,-38,-38.153,-12,12,79,2026-09-26T16:10Z` to the map URL, open it in a fresh tab and press **Play**.

Links without a supported `lang` parameter always open in English. Choosing a language in **Settings** adds or updates `lang` in the address bar. Bookmark or share that URL to keep the selected language.

[English](https://hivemap.coderseed.win/?lang=en) · [Українська](https://hivemap.coderseed.win/?lang=uk) · [Русский](https://hivemap.coderseed.win/?lang=ru) · [Français](https://hivemap.coderseed.win/?lang=fr) · [Deutsch](https://hivemap.coderseed.win/?lang=de) · [Polski](https://hivemap.coderseed.win/?lang=pl) · [Español](https://hivemap.coderseed.win/?lang=es) · [Português](https://hivemap.coderseed.win/?lang=pt)

## Run locally

Clone the repository and serve the app with Python 3.

```sh
git clone https://github.com/nyronkeel/hivemap.git
cd hivemap
python3 -m http.server 8080 --bind 127.0.0.1 --directory app
```

Open [localhost](http://127.0.0.1:8080/). The web version uses static files and needs no package installation or API keys. Both editions bundle Three.js locally. Full 3D flight requires WebGL 2.

The standard view and `?sync=1` use the same synchronized renderer. If a browser has trouble displaying the map, try [Canvas presentation](https://hivemap.coderseed.win/?canvas=1). It copies the completed Three.js frame to a 2D canvas and keeps the same camera, textures and flight controls. Without WebGL 2, the map switches to a lightweight 2D overview with limited depth and no street flight.

### Data sources and settings

**Settings → Surface textures** switches between **From open sources** (default) and **Hive Map · procedural**. The map reloads at your camera position. Both sets use the same coastline mask and elevation. The web edition downloads only the selected surface as you move. The standalone file includes both sets and never contacts data providers.

The web edition enables **Online city data** and **Online forecasts** by default. Turn either off in Settings. Preferences are stored in the browser when storage is available. The switches also appear in Map layers and Clouds and wind respectively.

- **Search** runs locally. The index of 162,535 places loads on the first search or close approach. Search terms and GPS readings stay in the browser. Third-party tile servers can infer the approximate area in view from tile coordinates and receive your IP address.
- **Cities** show 8,654 mapped urban areas as solid outlines and estimated ones as dashed lines. Local surveys cover parts of Kyiv, Paris, Prague, New York, Odesa and Monaco. For additional detail the web renderer requests OpenFreeMap vectors and can recover missing layers through VersaTiles. Both use OpenStreetMap. Mapzen and Mapterhorn supply elevation. The browser builds the geometry and estimates missing blocks. Generated streets, building heights and facades can differ from the actual city.
- **Weather** uses the same cloud and wind field across the central map, ground and streets. The browser requests only the required fields of a global NOAA GFS forecast from AWS or Google Cloud, without a location query. Fast playback pauses downloads. When the current data is unavailable, the map can reuse a previous field for up to 72 hours or simulate clouds. Outer clouds and the vortex are simulated separately.

### Explore a camera route

With Playwright, a WebGL 2 browser and FFmpeg installed, run `node app/source/cinematic.cjs --film /tmp/journey.mp4` from the repository root. Set `CHROME` to a local Chrome executable if needed. Append shot names such as `downtown avenue walk soho harbour` to record just those clips. The recorder blocks external requests and renders 24 samples per second of model time. Use [flight-profile.cjs](app/source/flight-profile.cjs) to measure interactive performance.

For smoother edges in stills and films, set `HIVE_SSAA=2`. The recorder renders at twice the width and height, then downsamples the composite. The output defaults to 960 × 540 in this mode. Set `WIDTH` to a multiple of 32 from 320 to 1120 to change it.

Run `WIDTH=768 node app/source/cinematic.cjs --live mott broadway soho` for the same camera paths at a fixed render size. This measures frame submissions in real time after the local tiles load, without video encoding. Check the 95th percentile and longest interval alongside the average. For first-use stalls and motion across map layers, run `node app/source/flight-profile.cjs --movement`.

Standard and High retain the resting WebGL buffer size during gestures, playback and flights. Device limits and the selected quality still apply. Eco keeps adaptive resolution. Run `FROM=0 TO=22000 FRAMES=12 node app/source/altitude-profile.cjs` with hardware WebGL 2, Playwright and `CHROME` set to the browser executable. The default 1280 × 720 sweep rotates over Kyiv at eye level and at 100 m intervals. Each row reports submissions, slow frames, entry time and drawing buffer size. Use `node app/source/flight-profile.cjs --descent` for the continuous approach with the street camera.

Run `node app/source/flight-profile.cjs --descent --gpu` separately to time each rendering pass with `EXT_disjoint_timer_query_webgl2`. It reports the median, 95th percentile, peak time and altitude at the peak. The terrain pass includes atmospheric shading. GPU queries can affect frame pacing, so use the ordinary descent run to compare submission rates.

Run `node app/source/world-relief-check.cjs` with `dwebp` and `pngtopnm` to check the world coordinate grid, regional elevation seams and the local mountain handoff. Add `--sample` for a short run. These checks cover alignment with bundled data. Survey accuracy and individual buildings require separate checks.

### Optional offline edition

With Node.js and Python 3 installed, run the following command from the repository root.

```sh
python3 -B app/source/build.py
```

Open the resulting **HiveMap.html** in a browser. This self-contained file works without a network connection. The build also generates local file helpers inside the app directory. Git ignores those copies.

## Fork the project

The original code is released under [0BSD](LICENSE). You can copy, modify, redistribute or sell it, including as part of a commercial project. No donation or credit is required for the original code. Third-party material has separate terms listed below.

Read [AGENTS.md](AGENTS.md) for a guide to the code, data generators, translations and tests. When reporting a problem, include the view, language, browser and steps to reproduce it. Please leave private location data out of public issues.

### Rendering techniques

| Implementation | What it does | Reference |
| --- | --- | --- |
| [City models](app/source/model_geometry.py) | Pack the original geometry in Python and export optional OBJ files for inspection. | [Sculta](https://github.com/wrong-nebula/sculta) |
| [Tree geometry](app/forest.js) | Share three mesh resolutions for map and meadow trees. Bake small branches into fixed, depth-separated sections. Distant crowns use [woodland silhouettes](app/source/woodland.cpp) and a ground mask derived from the same roots. | [NVIDIA models](https://github.com/nvpro-samples/vk_forest_ray_tracing#getting-the-assets), [model converter](app/source/tree-import.py) and [Sculta trunk](app/source/trunk.sculta) |
| [Tree visibility](app/city-draw.js) | Group roots in 128 m zones, select detail by projected height and upload only changed instance ranges. Retain offscreen shadow casters. | [ProcThreeTree](https://github.com/SamG-Coder/ProcThreeTree/blob/v2.27.0/src/forest/distance.js) and [NVIDIA forest implementation notes](https://github.com/nvpro-samples/vk_forest_ray_tracing/blob/main/IMPLEMENTATION_NOTES.md) |
| [Terrain](app/surface.js) | Keep the first terrain hit stable through motion. Blend survey heights in the same coordinates for the camera, surface and shoreline. | [NVIDIA terrain and material sampling](https://github.com/nvpro-samples/vk_forest_ray_tracing/blob/main/IMPLEMENTATION_NOTES.md#terrain-module-srcterrain) |
| [Cloud sampling](app/atmosphere.js) | Preserve the spacing of samples along each ray. Skip wind phases with zero weight. | [Cloud Lab ray marcher](https://github.com/lovisdotio/cloud-lab/blob/ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3/engine/trace.glsl) |
| [Film export](app/source/cinematic.cjs) | Combine four scene samples per output pixel when supersampling is enabled. | [C++ 3D Styles](https://github.com/petergpt/cpp-3d-styles/blob/main/skills/code-to-video-cpp/library/source/126c/src/126/main.cpp) |
| [Camera paths](app/source/cinematic.cjs) | Space the camera along a centripetal spline by distance in local metres. Turn through the shortest angle and ease the gaze independently. | [Three.js curves](https://github.com/mrdoob/three.js/blob/dev/src/extras/core/Curve.js) and [Cesium camera flight](https://github.com/CesiumGS/cesium/blob/main/packages/engine/Source/Scene/CameraFlightPath.js) |
| [Material generator](app/source/surfaces.py) | Synthesize periodic height and color fields with random phases and local oriented packets. Compute both normal components from the same height field. | [Random phase textures](https://www.ipol.im/pub/art/2011/ggm_rpn/) and [sparse Gabor noise](https://graphics.cs.kuleuven.be/publications/LLDD09PNSGC/) |
| [Ground shader](app/ground.js) | Blend scales on the 4,096 m grid, reduce displacement in fine grains and vary reflections with terrain slopes. | We tested the orientation change inspired by [Practical Real-Time Hex-Tiling](https://jcgt.org/published/0011/03/05/). It was too costly on the test GPU. The current shader keeps the original sampling axes. |
| [Local surveys](app/source/city-import.py) | Keep complete rings across tile boundaries and pack coordinates once. The browser separates courtyards, builds the mesh and fills gaps with estimated blocks. | [MapLibre extrusions](https://github.com/maplibre/maplibre-gl-js/blob/main/src/data/bucket/fill_extrusion_bucket.ts), [NYC building metadata](https://github.com/CityOfNewYork/nyc-geo-metadata/blob/main/Metadata/Metadata_BuildingFootprints.md) and [Overture building fields](https://docs.overturemaps.org/schema/reference/buildings/building/) |

The procedural set uses [UDel climate normals](https://psl.noaa.gov/data/gridded/data.UDel_AirT_Precip.html), [SRTM15+](https://doi.org/10.1029/2019EA000658), [MODIS land cover, vegetation and albedo via NCAR](https://www2.mmm.ucar.edu/wrf/src/wps_files/), the original polar artwork and the shared land mask. [The day generator](app/source/landscape.py) uses numerical climate, relief and land-cover fields. [The night generator](app/source/nightlights.py) estimates light density from settlements and their proximity. The connecting lights do not trace surveyed roads.

The importer also reads local [Microsoft building extracts](https://github.com/microsoft/GlobalMLBuildingFootprints) as compressed GeoJSON lines. Use adjacent files from one survey and `--tile-range X0 Y0 X1 Y1` to build a buffered region. Preserve the data provider's terms with any derived package. Estimated roof heights use the floor count when available, otherwise a repeatable approximation based on the footprint.

## Support the author

I built Hive Map in Ukraine, where I live through the war and missile attacks. I currently have no income and I’m in debt. If you enjoy the map and are able to help, any donation supports me personally and helps me keep working on the project. Thank you.

[Visit the project’s support section](https://hivemap.coderseed.win/#support)

## Sources and licenses

The [0BSD license](LICENSE) covers the project's original code. The libraries, fonts, data, maps and images listed below retain their own terms, including when encoded in JavaScript or included in a single-file build. Keep the applicable notices and attribution when redistributing them.

<details>
<summary>Show sources, data credits and usage terms</summary>

### Code, astronomy and fonts

| Component | Source and terms |
| --- | --- |
| 3D rendering | [Three.js r187](https://github.com/mrdoob/three.js/tree/r187) © 2010–2026 three.js authors. The MIT notice is in [vendor/three.js](app/vendor/three.js). |
| Solar and lunar positions, phases, sidereal time and seasons | [Astronomy Engine 2.1.19](https://github.com/cosinekitty/astronomy) © 2019–2023 Don Cross. The MIT notice is in [vendor/astronomy.js](app/vendor/astronomy.js). |
| Building roofs and courtyards | [Earcut](https://github.com/mapbox/earcut) © 2026 Mapbox. The ISC notice is in [city-mesh.js](app/city-mesh.js). |
| Star positions, magnitudes and constellation outlines | XHIP, E. Anderson and Ch. Francis (2012), prepared by Olaf Frohn for [d3-celestial](https://github.com/ofrohn/d3-celestial/tree/7e720a3de062059d4c5400a379146a601d9010e0/data). The project selects 2,565 stars, normalizes right ascension and encodes constellation lines as pairs of HIP identifiers. The [BSD 3-Clause](https://github.com/ofrohn/d3-celestial/blob/7e720a3de062059d4c5400a379146a601d9010e0/LICENSE) notice is in [catalog.js](app/catalog.js). |
| Inter, Latin and Cyrillic WOFF2 subsets | © 2016 [The Inter Project Authors](https://github.com/rsms/inter). [SIL Open Font License 1.1](app/fonts/OFL.txt). |

### Tree models

The [maple and pine bundle](app/terrain/base/tree-models.js) contains adaptations of SM_Maple_A1_5 and SM_Pine_A1_1 from the [NVIDIA forest assets](https://github.com/nvpro-samples/vk_forest_ray_tracing#getting-the-assets) dated 2026-11-12. © 2025–2026 NVIDIA CORPORATION & AFFILIATES, MIT. The bundle includes the full notice and works offline. WebGL 2 uses instanced rasterization and cached shadows. The Vulkan ray tracing and DLSS components are specific to the NVIDIA sample.

The [NVIDIA group and instance passes](https://github.com/nvpro-samples/vk_forest_ray_tracing/blob/main/IMPLEMENTATION_NOTES.md#forest-module-srcforest) inform three stages here.

- The city worker records a canopy mask at the same positions as the tree roots. It blends into the ground colour when the district geometry fades. It never changes the elevation under a road or building.
- For nearby zones, JavaScript checks visibility and chooses a mesh by projected height. The GPU draws multiple copies with shared geometry and textures. The vertex shader anchors each trunk to the local terrain triangle and bends the tips in the wind.
- Beyond the mesh range, a shared set of fixed silhouettes and a raised crown replace the individual branches. The shadow pass retains trees outside the camera view. The camera never controls branch orientation.

To reproduce the bundle, place the six model and texture files listed in [tree-import.py](app/source/tree-import.py) and their LICENSE in one directory. The converter verifies the inputs and requires Python 3.10+, NumPy, Pillow with WebP, a C++17 compiler and [Sculta 0.6.0](https://github.com/wrong-nebula/sculta/releases/tag/v0.6.0) on `PATH`. Sculta builds the trunk and branch sections offline from [trunk.sculta](app/source/trunk.sculta). The converter fits their side walls to the NVIDIA skeleton and omits the internal caps. Run `python3 -B app/source/tree-import.py INPUT_DIR OUTPUT.js` from the repository root.

### Maps, elevation and city data

- [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) supplies public-domain country outlines, coastlines, boundaries and label points from [version 5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson). Its multilingual names draw on [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) (CC0). Outlines, labels and areas are generalized for display.
- [GeoNames](https://www.geonames.org/) provides the [cities1000 gazetteer](https://download.geonames.org/export/dump/readme.txt) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Hive Map filters records, selects alternate names, rounds coordinates and packs names, country codes and populations into [city-data.js](app/city-data.js).
- [Additional spellings](app/city-aliases.js) come from the same GeoNames dataset. The [generator](app/source/city-aliases.py) matches records by country, name and coordinates. Run `node app/source/city-catalog-check.cjs --all` to check every place name, namesake group and country filter in the local index.
- [Localized city names](app/city-locales.js) use the language tags in GeoNames [alternateNamesV2](https://download.geonames.org/export/dump/readme.txt) under CC BY 4.0. The generator links them to cities1000 and keeps current forms for the eight interface languages. Search accepts alternate spellings independently of the display language.
- [Natural Earth Urban Areas at 1:10 million](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-urban-area/) supplies public-domain built-up areas. Hive Map simplifies the polygons and matches them to GeoNames places. These outlines can span multiple municipalities.
- [OpenFreeMap](https://openfreemap.org/) · [© OpenMapTiles](https://openmaptiles.org/) · [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). OpenStreetMap data is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The [OpenMapTiles license](https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md) covers cartographic design under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and code under BSD 3-Clause.
- [VersaTiles](https://versatiles.org/terms/) supplies additional OpenStreetMap vectors and elevation tiles from [Mapterhorn and its data contributors](https://mapterhorn.com/attribution/). See [OpenFreeMap terms](https://openfreemap.org/tos/).
- [Regional water polygons](app/water-data.js) around Kyiv, Paris, Prague and New York are derived from [VersaTiles Shortbread](https://download.versatiles.org/osm-vector/) at zoom 9. Hive Map filters inland water and delta-encodes the rings. © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- The original vector tiles for parts of Kyiv, Paris, Prague and New York are in `app/terrain/city/14/{x}/{y}.pbf.gz`. The app draws buildings, roads and vegetation from the vector data and estimates missing details.
- The Kyiv river crossing and east bank include six [OpenFreeMap](https://openfreemap.org/) tiles from snapshot `20261227_080001_pt` (z14, x 9583–9584, y 5523–5525), with two matching [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (z12, x 2396, y 1380–1381). Retrieved December 31, 2026. Data credits and licenses above and below apply to these unmodified files.
- NYC Open Data, Office of Technology and Innovation. [Building Footprints](https://data.cityofnewyork.us/d/5zhs-2jue) and [Citywide Street Centerline](https://data.cityofnewyork.us/d/inkn-q76z), retrieved December 20, 2026. Tile `14/4824/6159` includes a surveyed part of Lower Manhattan. We selected buildings, garages and roadway segments, converted feet to metres and quantized the coordinates. The renderer estimates one missing roof height. The importer infers road classes from widths. Surrounding blocks and greenery can be procedural.
- NYC Parks, [2015 Street Tree Census](https://data.cityofnewyork.us/d/uvpi-gqnh). The same tile includes 3,858 historic street tree locations recorded as alive, with trunk diameter in inches. Heights are estimates. The worker checks for conflicts with the current street map. The Broadway camera path crosses Prince Street. Crosswalk paint is inferred from road junctions and widths.
- [IGN BD TOPO®](https://www.data.gouv.fr/datasets/bd-topo-r), [Open Licence 2.0](https://www.data.gouv.fr/pages/legal/licences/etalab-2-0), retrieved December 20, 2026 via Géoplateforme WFS. For Monaco we filtered in-service road and path segments from `troncon_de_route`, excluding ferries and underground sections. The local marine mask uses the high-water lines from `limite_terre_mer` with a 1.5 m line simplification tolerance.
- [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints), November 12, 2026. Parts of Odesa (quadkey `120321213`) and Monaco (`120223030`) include machine-detected outlines. The browser estimates missing heights. The following terms apply to these data.

<details>
<summary>Microsoft data license</summary>

Community Data License Agreement - Permissive - Version 2.0

This is the Community Data License Agreement - Permissive, Version 2.0 (the "agreement"). Data Provider(s) and Data Recipient(s) agree as follows:

1. Provision of the Data

1.1. A Data Recipient may use, modify, and share the Data made available by Data Provider(s) under this agreement if that Data Recipient follows the terms of this agreement.

1.2. This agreement does not impose any restriction on a Data Recipient's use, modification, or sharing of any portions of the Data that are in the public domain or that may be used, modified, or shared under any other legal exception or limitation.

2. Conditions for Sharing Data

2.1. A Data Recipient may share Data, with or without modifications, so long as the Data Recipient makes available the text of this agreement with the shared Data.

3. No Restrictions on Results

3.1. This agreement does not impose any restriction or obligations with respect to the use, modification, or sharing of Results.

4. No Warranty; Limitation of Liability

4.1. All Data Recipients receive the Data subject to the following terms:

THE DATA IS PROVIDED ON AN "AS IS" BASIS, WITHOUT REPRESENTATIONS, WARRANTIES OR CONDITIONS OF ANY KIND, EITHER EXPRESS OR IMPLIED INCLUDING, WITHOUT LIMITATION, ANY WARRANTIES OR CONDITIONS OF TITLE, NON-INFRINGEMENT, MERCHANTABILITY OR FITNESS FOR A PARTICULAR PURPOSE.

NO DATA PROVIDER SHALL HAVE ANY LIABILITY FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING WITHOUT LIMITATION LOST PROFITS), HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE DATA OR RESULTS, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.

5. Definitions

5.1. "Data" means the material received by a Data Recipient under this agreement.

5.2. "Data Provider" means any person who is the source of Data provided under this agreement and in reliance on a Data Recipient's agreement to its terms.

5.3. "Data Recipient" means any person who receives Data directly or indirectly from a Data Provider and agrees to the terms of this agreement.

5.4. "Results" means any outcome obtained by computational analysis of Data, including for example machine learning models and models' insights.

</details>

- [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) provide elevation through Terrarium PNGs, including offline tiles in `app/terrain/city/12/{x}/{y}.png`. The [data sources and licenses](https://github.com/tilezen/joerd/blob/master/docs/data-sources.md) and [required credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) vary by region.

#### Elevation credits by region

| Coverage | Credits |
| --- | --- |
| Europe | EU-DEM layers produced with Copernicus data and information funded by the European Union |
| United States and global coverage | USGS 3DEP (formerly NED), GMTED2010 and SRTM. NOAA ETOPO1 |
| ArcticDEM | DigitalGlobe, Inc. imagery, funded by US National Science Foundation awards 1043681, 1559691 and 1542736 |
| Australia | © Commonwealth of Australia (Geoscience Australia), 2017 |
| Austria | © offene Daten Österreichs, Digitales Geländemodell (DGM) Österreich |
| Canada | Contains information licensed under the Open Government Licence – Canada |
| Mexico | INEGI, Continental relief, 2016 |
| New Zealand | © 2011 Crown copyright, Land Information New Zealand and the New Zealand Government. All rights reserved. |
| Norway | © Kartverket |
| United Kingdom | © Environment Agency copyright and/or database right, 2015. All rights reserved. |

### Satellite imagery, ice and terrain

The default terrain includes NASA imagery processed into local files. Both editions also include a selectable procedural surface. See [NASA Earth Science](https://science.nasa.gov/earth/faq/) and [NASA media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) for reuse and third-party rights. Crediting a source does not imply its endorsement.

| Layer | Source |
| --- | --- |
| Daytime surface | [Blue Marble Next Generation, July 2004](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/), Reto Stöckli, NASA Earth Observatory and NASA Goddard Space Flight Center |
| Height field | [NASA Earth Observatory topography and bathymetry](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/topography-bathymetry-maps/) from the [GEBCO_08 Grid](https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use), public domain with source acknowledgment. Vertical exaggeration is applied. |
| Land mask | [Draining the Oceans](https://science.nasa.gov/svs/draining-the-oceans/), Horace Mitchell, NASA Scientific Visualization Studio, NASA GSFC |
| City lights | [Black Marble 2016](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/), Joshua Stevens, NASA Earth Observatory, with Suomi NPP VIIRS data processed with Miguel Román, NASA GSFC. The renderer colors the grayscale image and adds glow. |
| Sea ice | [Mawson Coast, East Antarctica, December 16, 2011](https://science.nasa.gov/earth/earth-observatory/ice-varieties-along-the-antarctic-coast-76821/), Aqua MODIS, Jeff Schmaltz, LANCE/EOSDIS MODIS Rapid Response Team, NASA GSFC. Fragments are combined into an ice field. |
| Cave walls | [Aerial Rocks 02](https://polyhaven.com/a/aerial_rocks_02), Rob Tuytel, Poly Haven, [CC0](https://creativecommons.org/publicdomain/zero/1.0/). One channel supplies rock texture. |

#### Surface detail

The surface texture combines eight single-channel contrast samples. Processing removes average brightness and blends edges for tiling. The patterns add visual detail and do not locate individual features. Each link points to the NASA Earth Observatory source.

| Sample | Image and data credits |
| --- | --- |
| [Romanian farmland](https://science.nasa.gov/earth/earth-observatory/romanias-patchwork-of-farm-fields-147400/) | Joshua Stevens, Landsat 8, USGS |
| [Empty Quarter dunes](https://science.nasa.gov/earth/earth-observatory/empty-quarter-arabian-peninsula-77714/) | Jesse Allen and Robert Simmon, Landsat 7, USGS |
| [Bahamas sand banks](https://science.nasa.gov/earth/earth-observatory/ocean-sand-bahamas-2780/) | Serge Andrefouet, University of South Florida |
| [Himalayan slopes](https://science.nasa.gov/earth/earth-observatory/snow-free-glaciers-in-winter-147840/) | Lauren Dauphin, Landsat, USGS |
| [Appalachian Mountains](https://science.nasa.gov/earth/earth-observatory/appalachian-mountains-80088/) | ISS Crew Earth Observations, NASA, ISS033-E-22378 |
| [Internal waves in the Tsushima Strait](https://science.nasa.gov/earth/earth-observatory/internal-waves-in-the-tsushima-strait-7230/) | Jesse Allen, NASA/GSFC/METI/ERSDAC/JAROS, U.S./Japan ASTER Science Team |
| [UAE foothills](https://science.nasa.gov/earth/earth-observatory/digging-back-in-time-in-the-uae/) | Lauren Dauphin, Landsat 8, USGS |
| [Himalayan glacier](https://science.nasa.gov/earth/earth-observatory/himalayan-glacier-southern-china-43391/) | Jesse Allen and the NASA EO-1 team, ALI |

### Moon, clouds and weather

- INOVE, [Solar System Scope](https://www.solarsystemscope.com/textures/), based on NASA data, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Moon 2K](https://www.solarsystemscope.com/textures/download/2k_moon.jpg) supplies the albedo of the lunar sphere. Its illuminated side follows the Sun and the selected phase.
- [NOAA NCEP Global Forecast System](https://registry.opendata.aws/noaa-gfs-bdp-pds/) supplies forecasts through [NOAA Open Data](https://www.noaa.gov/nodd/datasets) partners and the saved cloud and wind grids for 15 December 2026 at 03:00 UTC. The map can reuse that snapshot for up to 72 hours after its timestamp.
- The archived mask `app/terrain/base/observed.jpg` **contains modified EUMETSAT data** from [Live Cloud Maps](https://clouds.matteason.co.uk/) by [Matt Eason](https://github.com/matteason/live-cloud-maps). Neither edition loads this image.

### Polar lands and outer worlds

The four polar lands follow the layout of Mercator’s Arctic map. The polar texture was generated with OpenAI and color-matched to the surrounding imagery.

The outer coastlines and place names draw on [The World Beyond the Ice Wall 3.0 by Ohawhewhe](https://www.deviantart.com/ohawhewhe/art/THE-WORLD-BEYOND-THE-ICE-WALL-3.0-968699994). Hive Map builds the terrain from coastline coordinates, elevation profiles and surface samples. The original illustration is not bundled. The cave and neighboring worlds use procedural geometry.

Historical references include [Princeton University on Mercator](https://static-prod.lib.princeton.edu/visual_materials/maps/websites/northwest-passage/mercator), the Library of Congress on [Frisland](https://blogs.loc.gov/maps/2019/10/the-mysterious-island/) and [Hy-Brasil](https://blogs.loc.gov/maps/2020/06/hy-brasil-the-supernatural-island/), and the [Crocker Land expedition maps](https://collections.lib.uwm.edu/digital/collection/agsny/id/3988/).

The dome concept draws on Oleg Artemyev's demonstration and [Walter Bislin's FE-Dome App](https://walter.bislins.ch/bloge/index.asp?page=Source+Code%3A+FE%2DDome+App).

</details>
