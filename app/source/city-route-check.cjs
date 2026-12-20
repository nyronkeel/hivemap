'use strict';
// Test the serialized worker with the same post-road RGBA layout as raster().
const assert=require('node:assert/strict'),fs=require('node:fs');
const src=fs.readFileSync(__dirname+'/../city-worker.js','utf8');
const {palette,waterRoute}=Function(src.replace('self.onmessage=','return {palette,waterRoute};self.onmessage=')+
  ';return cityWorker()')();
const water=[...Buffer.from(palette.water.slice(1),'hex'),128];
for(const size of [640,1024]){
  const span=1600,px=new Uint8ClampedArray(size*size*4);
  const detect=buildings=>waterRoute(px,span,size,buildings||[]);
  assert.equal(detect(),undefined);
  // A diagonal channel crossed by a narrow bridge at the tile centre.
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    if(Math.abs(x-y)*span/size<145&&x!==size/2)px.set(water,4*(x+y*size));
  }
  const result=detect();
  assert(result);
  assert.deepEqual(detect(),result);
  const [x,y,u,v,a,b]=result;
  assert(Math.abs(u*u+v*v-1)<1e-8&&b*b/a>=21);
  for(let i=0;i<1024;i++){
    const t=i*Math.PI/512,along=a*Math.cos(t),side=b*Math.sin(t);
    const cx=x+(u*along-v*side)/span,cy=y+(v*along+u*side)/span;
    assert(Math.min(cx,cy,1-cx,1-cy)>8/span);
    assert(Math.abs(cx-cy)*span<145-8*Math.SQRT2);
    assert(Math.abs(cx-.5)*span>8);
  }
  const roof={minHeight:2,rings:[[[0,0],[1,0],[1,1],[0,1]]]};
  assert.equal(detect([roof]),undefined);
  // No accepted route may cross a one-pixel road or pass under a roof.
  for(let x=0;x<size;x+=24)for(let y=0;y<size;y++)px[(x+y*size)*4]=0;
  assert.equal(detect(),undefined);
}
console.log('OK — city launch clearance, bridges, elevated buildings and compact tiles');
