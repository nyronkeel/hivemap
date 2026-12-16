// node source/orloj-check.cjs
const fs=require('node:fs'),assert=require('node:assert/strict');
const Orloj=Function(fs.readFileSync(__dirname+'/../orloj.js','utf8')+';return Orloj')();
const d=Math.PI/180;
const p={time:Date.UTC(2026,11,15,12),lon:14.42,frame:{},sky:{sun:{lat:8,lon:14.42},moon:{lat:20,lon:7}}};
let count=0;
for(const lat of [-90,-65,-18,-.00001,0,45,50.08,80,90])for(let i=0;i<24;i++){
  p.lat=lat;p.frame.lst=i*15;p.sky.moon.lon=124-16*i;
  const g=Orloj.geometry({...p,mechanical:true});
  for(const body of [g.sun,g.moon]){
    const r=Math.hypot(body.xy[0]-g.z[0],body.xy[1]-g.z[1]);
    assert(Math.abs(r-g.zr)<1e-10,'The mechanical hand must follow the eccentric zodiac');
    assert(Math.abs(Math.cos(body.ha)+body.xy[1]/body.r)<1e-10);
  }
  for(let j=0;j<72;j++){
    const step=(g.angle(j*5*d)-g.angle((j+1)*5*d)+360*d)%(360*d);
    assert(step<.16 && step>.04,'Ecliptic divisions must run counterclockwise');
  }
  const {sun}=Orloj.geometry(p);
  assert(Math.abs(sun.dec-8*d)<1e-10&&sun.xy[0]===0&&sun.xy[1]<0);
  const horizon=g.altitude(0);
  if(!lat)assert(horizon.line===0);
  else if(Math.abs(lat)>1e-4){
    // At H = ±90°, dec = 0 the equator always intersects the horizon.
    assert(Math.abs(Math.hypot(g.eq,horizon.y)-horizon.r)<1e-9);
  }
  count++;
}
console.log('OK',count,'astrolabe geometries, including both poles and the equator');
