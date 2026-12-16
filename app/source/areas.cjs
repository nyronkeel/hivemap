'use strict';
// Run via areas.py, or pass its generated polygon file as the sole argument.
// The subdivision and rounding match source/area.cjs so that the original
// 22 control geometries can be compared byte by byte for each projection.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const Carto=require('../projection.js');

function measure(parts) {
  let area=0, flat=0;
  for(const polygon of parts)for(let k=0;k<polygon.length;k++){
    const ring=polygon[k];
    assert.deepEqual(ring[0],ring.at(-1));
    let A=0,F=0;
    for(let i=1;i<ring.length;i++){
      const [x,y]=ring[i-1],[xx,yy]=ring[i];
      const n=Math.max(1,Math.ceil(Math.hypot(xx-x,yy-y)*10)),dx=(xx-x)/n,dy=(yy-y)/n;
      let [u,v]=Carto.xy(y,x);
      for(let j=1;j<=n;j++){
        const [U,V]=Carto.xy(y+j*dy,x+j*dx);
        A+=dx*Math.PI/180*Carto.q(y+(j-.5)*dy)/Carto.qp;
        F+=.5*(u*V-U*v);u=U;v=V;
      }
    }
    area+=(k?-1:1)*Math.abs(A)*(Carto.km*Carto.K)**2;
    flat+=(k?-1:1)*Math.abs(F)*Carto.km**2;
  }
  assert(area>0 && flat>0 && Number.isFinite(flat/area));
  // Keep tiny geometries above zero. Values measure the generalized
  // polygons used here, not official figures for the represented states.
  const round=area<1 ? n=>+n.toFixed(6) : Math.round;
  return {geodetic:round(area),projected:round(flat),errorPct:+((flat/area-1)*100).toFixed(4)};
}

const polygons=JSON.parse(fs.readFileSync(process.argv[2]||0,'utf-8'));
assert.equal(Object.keys(polygons).length,250);
const report={};
for(const id of Object.keys(polygons).sort()){
  assert.match(id,/^[A-Z]{3}$/);
  report[id]=measure(polygons[id]);
}
const rows=Object.entries(report).map(([id,result])=>JSON.stringify(id)+':'+JSON.stringify(result));
const text='// Generalized Natural Earth polygons at 1:10m and 1:50m. Areas in km². Rebuild with source/areas.py.\nconst AREAS={\n'+rows.join(',\n')+'\n};\n';
fs.writeFileSync(path.join(__dirname,'..','areas.js'),text);
const large=Object.entries(report).filter(([,v])=>Math.abs(v.errorPct)>.1);
console.log(Object.keys(report).length,'areas,',large.length,'with |error| > 0.1%');
console.table(Object.fromEntries(large.sort((a,b)=>Math.abs(b[1].errorPct)-Math.abs(a[1].errorPct))));
