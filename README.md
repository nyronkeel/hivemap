<div align="center">
  <img src="app/logo.svg" width="108" height="108" alt="A sun above a map inside a glass dome and a hexagonal ice wall">
  <h1>Hive Map</h1>
  <p><strong>Honeycomb Earth Map</strong></p>
  <p>Explore the flat Earth and neighboring worlds beyond the ice walls on an interactive 3D map.<br>Watch day turn to night, track the weather and explore the night sky.</p>
  <p><a href="https://hivemap.coderseed.win/"><strong>Open the map</strong></a> · <a href="https://hivemap.coderseed.win/#hive">Visit the hive</a> · <a href="#run-locally">Run locally</a> · <a href="#support-the-author">Support the author</a></p>
</div>

## A world under glass

Start above the polar map. Tilt the camera toward the horizon, then zoom out to see 37 neighboring cells sharing the same ice walls. Each cell has its own landscape and sky. Return to the center to explore cities or set the clock for a different season.

Hive Map combines historical cartography with satellite imagery, street data and astronomical calculations. Use the time controls to follow the Sun and Moon above the map, then switch to ground view to see the sky from a point you choose.

| Try this | What to look for |
| --- | --- |
| [Beyond the ice](https://hivemap.coderseed.win/#outer) | Find the two outer rings and move between 18 destinations. |
| [The Arctic](https://hivemap.coderseed.win/#north) | Explore the four lands around the pole. Select NASA in Map layers for a satellite view. |
| [Street level](https://hivemap.coderseed.win/#city-prague) | Descend among the buildings of Prague. Nearby terrain and façades are reconstructions. |
| [Ground view](https://hivemap.coderseed.win/#ground) | Change the observation point and follow the Sun and Moon across the sky. |
| [The telescope](https://hivemap.coderseed.win/#stars) | Select a star and try different magnifications. |
| [Prague Orloj](https://hivemap.coderseed.win/#orloj) | Compare the astronomical clock’s historical mechanisms with calculated sky positions. |

### Controls and languages

The map uses the same controls at every zoom level.

- **Touch** — Drag with one finger to pan. Pinch to zoom, twist two fingers to rotate, or slide both up or down to tilt.
- **Mouse** — Drag with the left button to pan and scroll to zoom. Drag with the right button or hold **Shift** while dragging to rotate and tilt.
- **Keyboard** — Use **W, A, S, D** to move, the arrow keys to rotate and tilt, and **+** and **−** to zoom. Press **Space** to play or pause time, **G** for ground view, **T** for the telescope and **R** to reset the camera.

The interface starts in English. Choose a language in **Settings** or open a link below. The language selector saves your preference in the browser.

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

The map includes terrain, a weather snapshot, a star catalog and parts of Kyiv, Paris, Prague and New York. The browser calculates the sky for your location and time. The ground and city views sample the same cloud grid as the map.

Automatic updates request global cloud data. Turn off **Auto-refresh every 3 hours** in the cloud panel to use saved or simulated clouds. City loading starts off. Enable **Load online** to fetch additional streets and terrain for the area you visit. Typing searches local names. Only the online search button sends the query to Photon.

### Optional offline edition

With Node.js and Python 3 installed, run the following command from the repository root.

```sh
python3 -B app/source/build.py
```

Open the resulting **HiveMap.html** in a browser. This large, self-contained file includes the local data. Live features still require a network connection. The build also generates local file helpers inside the app directory. Git ignores those copies.

## Fork the project

The original code is released under [0BSD](LICENSE). You can copy, modify, redistribute or sell it, including as part of a commercial project. No donation or credit is required for the original code. Third-party material and online services have separate terms listed below.

Read [AGENTS.md](AGENTS.md) for a guide to the code, data generators, translations and tests. When reporting a problem, include the view, language, browser and steps to reproduce it. Please leave private location data out of public issues.

## Support the author

I built Hive Map in Ukraine, where I live through the war and missile attacks. I currently have no income and I’m in debt. If you enjoy the map and are able to help, any donation supports me personally and helps me keep working on the project. Thank you.

[Visit the project’s support section](https://hivemap.coderseed.win/#support)

## Sources and licenses

The [0BSD license](LICENSE) covers the project's original code. The libraries, fonts, data, maps and images listed below retain their own terms, including when encoded in JavaScript or included in a single-file build. Keep the applicable notices and attribution when redistributing them. Online providers set their own terms for accessing their services.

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

### Maps, elevation and city data

- [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) supplies public-domain country outlines, coastlines, boundaries and label points from [version 5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson). Its multilingual names draw on [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) (CC0). Outlines, labels and areas are generalized for display.
- [OpenFreeMap](https://openfreemap.org/) · [© OpenMapTiles](https://openmaptiles.org/) · [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). OpenStreetMap data is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The [OpenMapTiles license](https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md) covers cartographic design under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and code under BSD 3-Clause.
- The original vector tiles for the offline areas of Kyiv, Paris, Prague and New York are in `app/terrain/city/14/{x}/{y}.pbf.gz`. The app draws buildings, roads and vegetation from the vector data and estimates missing details. Online address search uses [Photon](https://github.com/komoot/photon) and OpenStreetMap data.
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

The renderer reprojects, rescales and shades imagery and combines it with generated relief. See [NASA Earth Science](https://science.nasa.gov/earth/faq/) and [NASA media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) for reuse and third-party rights. Crediting a source does not imply its endorsement.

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

- INOVE, [Solar System Scope](https://www.solarsystemscope.com/textures/), based on NASA data, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Moon 2K](https://www.solarsystemscope.com/textures/download/2k_moon.jpg) is projected onto a disk with simulated phases and lighting.
- **Contains modified EUMETSAT data**. [Live Cloud Maps](https://clouds.matteason.co.uk/) by [Matt Eason](https://github.com/matteason/live-cloud-maps) supplies the observed cloud mask. The app reprojects the mask, crops it near the poles and adds wind and volumetric effects.
- [NOAA NCEP Global Forecast System](https://registry.opendata.aws/noaa-gfs-bdp-pds/) supplies four cloud cover grids. The saved snapshot also contains wind vectors. For online updates, Hive Map computes cloud drift locally. When no usable data is available, a deterministic simulation supplies cloud cover and motion.

### Polar lands and outer worlds

The four polar lands follow the layout of Mercator’s Arctic map. The polar texture was generated with OpenAI and color-matched to the surrounding imagery.

The outer coastlines and place names draw on [The World Beyond the Ice Wall 3.0 by Ohawhewhe](https://www.deviantart.com/ohawhewhe/art/THE-WORLD-BEYOND-THE-ICE-WALL-3.0-968699994). Hive Map builds the terrain from coastline coordinates, elevation profiles and surface samples. The original illustration is not bundled. The cave and neighboring worlds use procedural geometry.

Historical references include [Princeton University on Mercator](https://static-prod.lib.princeton.edu/visual_materials/maps/websites/northwest-passage/mercator), the Library of Congress on [Frisland](https://blogs.loc.gov/maps/2019/10/the-mysterious-island/) and [Hy-Brasil](https://blogs.loc.gov/maps/2020/06/hy-brasil-the-supernatural-island/), and the [Crocker Land expedition maps](https://collections.lib.uwm.edu/digital/collection/agsny/id/3988/).

The dome concept draws on [Oleg Artemyev's demonstration](https://artemjew.ru/antidelusion/flat-earth-dome-model/) and [Walter Bislin's FE-Dome App](https://walter.bislins.ch/bloge/index.asp?page=Source+Code%3A+FE%2DDome+App).

</details>
