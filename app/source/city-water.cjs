'use strict';
// Run from the repository root with uncompressed Shortbread z9 MVT files
// named x-y.pbf. Keep the buffered coordinates and the original winding.
// The file contains inland polygons only. Sea and river lines stay separate.
const fs=require('node:fs'),path=require('node:path');
const [input,output]=process.argv.slice(2);
if(!input||!output)throw Error('Usage: node app/source/city-water.cjs INPUT_DIR OUTPUT_FILE');
const decodeCity=Function(fs.readFileSync('app/city-decode.js','utf8')+'\nreturn decodeCity;')();

function pack(areas){
  const bytes=[];
  function uint(value){
    while(value>=128){bytes.push(128|(value&127));value>>>=7}
    bytes.push(value);
  }
  for(const area of areas){
    if(area.kind!=='water')continue;
    for(const ring of area.rings){
      uint(ring.length);
      let x=0,y=0;
      for(const [u,v] of ring){
        const a=Math.round(u*4096),b=Math.round(v*4096),dx=a-x,dy=b-y;
        uint((dx<<1)^(dx>>31));uint((dy<<1)^(dy>>31));
        x=a;y=b;
      }
    }
  }
  return Buffer.from(bytes).toString('base64');
}

const tiles={};
for(const name of fs.readdirSync(input).sort()){
  if(!name.endsWith('.pbf'))continue;
  const match=/^(0|[1-9]\d{0,2})-(0|[1-9]\d{0,2})\.pbf$/.exec(name);
  if(!match||+match[1]>=512||+match[2]>=512)throw Error('Invalid z9 tile name: '+name);
  const x=+match[1],y=+match[2];
  const data=decodeCity(fs.readFileSync(path.join(input,name)),9,x,y);
  tiles[x+'/'+y]=pack(data.areas);
}
if(!Object.values(tiles).some(Boolean))throw Error('No inland water polygons found');
const header='// Inland water at z9 from VersaTiles Shortbread, https://download.versatiles.org/osm-vector/\n'+
  '// © OpenStreetMap contributors, https://www.openstreetmap.org/copyright (ODbL 1.0)\n';
fs.writeFileSync(output,header+'globalThis.cityWater='+JSON.stringify(tiles)+';\n');
