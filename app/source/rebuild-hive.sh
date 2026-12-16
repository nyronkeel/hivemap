#!/usr/bin/env bash
# Regenerate only the fictional neighbouring worlds and the offline bundle.
set -euo pipefail
export VIPS_CONCURRENCY=1
src=$(cd "$(dirname "$0")" && pwd)
atlas=$(dirname "$src")
out=$(dirname "$atlas")
tmp=$(mktemp -d "$out/.hive.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
cd "$tmp"
mkdir work
node "$src/hive.cjs"
djpeg -scale 1/8 -pnm "$out/World-9216.jpg" | tail -c 3981312 >work/center.raw
node - "$atlas/textures.js" <<'NODE'
const fs = require('node:fs');
const t = Function(fs.readFileSync(process.argv[2],'utf8')+';return textures')();
for(const k of ['day','ice']) fs.writeFileSync('work/'+k+'.jpg',Buffer.from(t[k].split(',')[1],'base64'));
NODE
vips thumbnail work/ice.jpg work/ice.raw 2048 --height 1536
vips crop work/day.jpg work/rock.raw 3770 749 524 250
vips crop work/day.jpg work/field.raw 3020 510 566 256
# July Blue Marble crops in geographic pixel coordinates. They are only
# needed while baking the fictional continents, never loaded by the browser.
vips crop work/day.jpg work/taiga.raw 4150 368 492 168
vips crop work/day.jpg work/dunes.raw 2660 930 352 164
vips crop work/day.jpg work/abyss.raw 280 1060 590 500
g++ -O3 -std=c++17 "$src/hive.cpp" -o work/cells -lwebp -lzstd
work/cells 8192
work/cells basin
# Draw the registered central chart before any downsampling or tiling.
node "$src/margins.cjs" --stage
ATLAS_DEST="$tmp/work/" work/cells
{ printf 'P6\n8192 8192\n255\n'; cat work/hive8192.rgb; } | cjpeg -quality 93 -outfile work/Hive-8192.jpg
djpeg -scale 1/8 work/Hive-8192.jpg | cjpeg -quality 94 -outfile work/Hive-preview.jpg
test "$(find work/hive -name '*.webp' | wc -l)" = 305
node "$src/verify.cjs"
cp -R work/hive "$atlas/terrain/"
mv work/hive.webp "$atlas/terrain/"
mv work/basin.webp "$atlas/terrain/"
mv work/bays.webp "$atlas/terrain/base/"
mv work/Hive-*.jpg "$out/"
python3 -B "$src/build.py"
