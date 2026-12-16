<div align="center">
  <img src="app/logo.svg" width="108" height="108" alt="A sun above a map inside a glass dome and a hexagonal ice wall">
  <h1>Hive Map</h1>
  <p><strong>Honeycomb Earth Map</strong></p>
  <p>Explore a fictional flat Earth and the worlds beyond its ice walls.<br>Follow the daylight, watch the clouds move and find stars in the night sky.</p>
  <p><a href="https://hivemap.coderseed.win/"><strong>Open the map</strong></a> · <a href="https://hivemap.coderseed.win/#hive">Visit the hive</a> · <a href="#run-locally">Run locally</a> · <a href="#support-the-author">Support the author</a></p>
</div>

## A world under glass

Start above the polar map. Tilt the camera toward the horizon, then zoom out to see 37 neighboring cells sharing the same ice walls. Each cell has its own landscape and sky. Return to the center to explore cities, compare historical charts or set the clock for a different season.

Hive Map blends historical cartography and imagined geography with real satellite imagery, street data and astronomical calculations. The flat world, domes and outer lands are fictional. Use the model for exploration and storytelling. Distances, directions and skies can differ from real observations.

| Try this | What to look for |
| --- | --- |
| [Beyond the ice](https://hivemap.coderseed.win/#outer) | Find the two outer rings and move between 18 destinations. |
| [The Arctic](https://hivemap.coderseed.win/#north) | Fade a historical plate over the modern map and compare coastlines. |
| [Street level](https://hivemap.coderseed.win/#city-prague) | Descend among the buildings of Prague. Nearby terrain and façades are reconstructions. |
| [Ground view](https://hivemap.coderseed.win/#ground) | Change the observation point and follow the Sun and Moon across the sky. |
| [The telescope](https://hivemap.coderseed.win/#stars) | Select a star and try different magnifications. |
| [Prague Orloj](https://hivemap.coderseed.win/#orloj) | Compare the astronomical clock’s historical mechanisms with calculated sky positions. |

### Controls and languages

Drag to explore, scroll or pinch to zoom, and hold **Shift** while dragging to rotate or tilt. Use **Space** to play or pause time, **G** for ground view, **T** for the telescope and **R** to reset the camera. The information panel contains more controls.

The interface starts in English. Choose a language in **Settings** or open a link below. The language selector saves your preference in the browser.

[English](https://hivemap.coderseed.win/?lang=en) · [Українська](https://hivemap.coderseed.win/?lang=uk) · [Русский](https://hivemap.coderseed.win/?lang=ru) · [Français](https://hivemap.coderseed.win/?lang=fr) · [Deutsch](https://hivemap.coderseed.win/?lang=de) · [Polski](https://hivemap.coderseed.win/?lang=pl) · [Español](https://hivemap.coderseed.win/?lang=es) · [Português](https://hivemap.coderseed.win/?lang=pt)

## Run locally

Clone the repository and serve the app with Python 3.

```sh
git clone https://github.com/nyronkeel/hivemap.git
cd hivemap
python3 -m http.server 8080 --bind 127.0.0.1 --directory app
```

Open [localhost](http://127.0.0.1:8080/). The web version uses static files and needs no package installation or API keys. For full 3D flight, use a browser with WebGL 2. A Canvas 2D overview is available when 3D rendering is unavailable.

The repository includes map tiles, an offline weather snapshot and sample city centers in Kyiv, Paris, Prague and New York. Online address searches, weather updates and additional city tiles send queries or geographic coordinates to the corresponding providers. You can turn off weather updates and online city loading in their panels.

### Optional offline edition

With Node.js, Python 3 and Pillow installed, run the following command from the repository root.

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

The renderer reprojects, rescales and shades imagery and combines it with generated relief. See [NASA Earth Science](https://science.nasa.gov/earth/faq/) and [NASA media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) for reuse and third-party rights. The model is fictional. Do not use it for navigation. Crediting a source does not imply its endorsement.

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

- INOVE, [Solar System Scope](https://www.solarsystemscope.com/textures/), based on NASA data, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Earth Clouds 2K](https://www.solarsystemscope.com/textures/download/2k_earth_clouds.jpg) drives opacity and motion for simulated clouds. [Moon 2K](https://www.solarsystemscope.com/textures/download/2k_moon.jpg) is projected onto a disk with simulated phases and lighting.
- **Contains modified EUMETSAT data**. [Live Cloud Maps](https://clouds.matteason.co.uk/) by [Matt Eason](https://github.com/matteason/live-cloud-maps) supplies the observed cloud mask. The app reprojects the mask, crops it near the poles and adds wind and volumetric effects.
- [NOAA NCEP Global Forecast System](https://registry.opendata.aws/noaa-gfs-bdp-pds/) supplies cloud layers and wind.
- [Open-Meteo](https://open-meteo.com/) provides hourly local weather data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app selects values for the observation point and simulation time. [Open-Meteo service terms](https://open-meteo.com/en/terms) limit the free hosted API to noncommercial use. For commercial operation, use a suitable plan, replace the service or disable local weather requests.

### Historical maps and imagined geography

The map collection contains reduced reproductions of eight works identified as public domain on Wikimedia Commons. The original file pages provide publication and rights information. Geographicus Rare Antique Maps supplied the Colton, Mercator–Hondius and Thomson reproductions. The overlay tool adjusts the scale and alignment of selected maps for comparison.

- [Joseph Colton, 1855](https://commons.wikimedia.org/wiki/File:1855_Colton_Map_of_the_Arctic_or_North_Pole_-_Geographicus_-_NorthernRegions-colton-1855.jpg)
- [Gerardus Mercator and Jodocus Hondius, 1606](https://commons.wikimedia.org/wiki/File:1606_Mercator_Hondius_Map_of_the_Arctic_%28First_Map_of_the_North_Pole%29_-_Geographicus_-_NorthPole-mercator-1606.jpg)
- [Samuel Rowbotham, 1881](https://commons.wikimedia.org/wiki/File:Rowbotham's_flat_Earth_map.jpg)
- [Orlando Ferguson, 1893](https://commons.wikimedia.org/wiki/File:Orlando-Ferguson-flat-earth-map.jpg)
- [John George Abizaid, 1920](https://commons.wikimedia.org/wiki/File:New_correct_map_of_the_flat_surface%2C_stationary_earth_LOC_2013585077.jpg)
- [John Thomson, 1814](https://commons.wikimedia.org/wiki/File:1814_Thomson_Map_of_the_Northern_Hemipshere_%5E_Arctic_-_Geographicus_-_NorthernHemipshere-thomson-1814.jpg)
- [Robert Stein, 1896](https://commons.wikimedia.org/wiki/File:PSM_V49_D338_Map_of_the_unknown_polar_regions.jpg)
- [Emanuel Bowen, circa 1747](https://commons.wikimedia.org/wiki/File:A_correct_draught_of_the_North_Pole_and_of_all_the_countries_hitherto_discovered_intercepted_between_the_pole_and_the_parallel_of_50_degrees.jpg)

The four polar lands are an artistic interpretation of historical cartography. The polar texture was generated with OpenAI and color-matched to the surrounding imagery. The outer lands, cave and neighboring worlds use procedural geometry.

Historical references include [Princeton University on Mercator](https://static-prod.lib.princeton.edu/visual_materials/maps/websites/northwest-passage/mercator), the Library of Congress on [Frisland](https://blogs.loc.gov/maps/2019/10/the-mysterious-island/) and [Hy-Brasil](https://blogs.loc.gov/maps/2020/06/hy-brasil-the-supernatural-island/), and the [Crocker Land expedition maps](https://collections.lib.uwm.edu/digital/collection/agsny/id/3988/). Island shapes and positions are illustrative.

The dome concept draws on [Oleg Artemyev's demonstration](https://artemjew.ru/antidelusion/flat-earth-dome-model/) and [Walter Bislin's FE-Dome App](https://walter.bislins.ch/bloge/index.asp?page=Source+Code%3A+FE%2DDome+App).

</details>
