'use strict';
// Exercise the shipped packed index without network, GPU, or canvas.
const assert=require('node:assert/strict'),fs=require('node:fs');
const source=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const data=source('channel-data'),runtime=source('city-coast');
assert(data.length<2e6);
const scope={};
const coast=Function('globalThis',data+'\n'+runtime+';return CityCoast')(scope);
assert.equal(coast.dry(25.19,55.25),undefined);
assert.equal(coast.shore(25.19,55.25),undefined);

// Reconstruct one shader lookup. Each RGBA texel covers 6x2 cells with
// a one-cell halo, so no additional texture fetch is needed at a seam.
function patch(x,y,start=0,end=1200){
  const bits=new Uint8Array(1200*100*4);
  for(let r=start;r<end;r+=300)coast.pack(bits,x,y,r,Math.min(end,r+300));
  const weights=t=>[.5*(1-t)**2,.5+t-t*t,.5*t*t];
  return (lat,lon)=>{
    const u=((lon+540-x*10)%360)*60,v=(90-y*10-lat)*60;
    const col=Math.floor(u),row=Math.min(1199,Math.floor(v));
    const k=4*(Math.floor(row/2)*200+Math.floor(col/6));
    const a=weights(u-col),b=weights(v-row);
    let dry=0;
    for(let j=0;j<3;j++)for(let i=0;i<3;i++){
      const bit=bits[k+row%2+j]>>(col%6+i)&1;
      const phi=Math.max(-90,Math.min(90,90-y*10-(row+j-.5)/60));
      assert.equal(bit,+coast.dry(phi,x*10-180+(col+i-.5)/60));
      dry+=bit*a[i]*b[j];
    }
    assert(Math.abs(dry-coast.shore(lat,lon))<1e-9,'Packed shoreline at '+lat+', '+lon);
    return dry;
  };
}
(async()=>{
  await coast.ready;
  assert.equal(scope.cityChannels,null);
  for(const [lat,lon] of [[25.19,55.25],[37.78,-122.43],[35.68,139.77],[46.48,30.73],
    [-17.77,178.32],[48.85,2.4],[-90,0]]){
    assert.equal(coast.dry(lat,lon),true);
    assert.equal(coast.dry(lat,lon-360),true);
    assert.equal(coast.dry(lat,lon+360),true);
  }
  // Coastal water adjacent to Dubai, San Francisco, Tokyo and Odesa,
  // plus Lake Superior, both sides of the date line and the Arctic Ocean.
  for(const [lat,lon] of [[25.22,55.15],[37.83,-122.33],[35.59,139.84],[46.42,30.8],
    [47.7,-87.5],[0,-180],[0,180],[90,0]])assert.equal(coast.dry(lat,lon),false);
  assert.equal(coast.dry(NaN,0),undefined);
  assert.equal(coast.dry(91,0),undefined);
  for(const p of [[NaN,0],[0,Infinity],[91,0],[-91,0]])assert.equal(coast.shore(...p),undefined);
  // Traverse the Odesa, San Francisco and Lake Superior shores. Check the
  // same Odesa pixels after moving the DEM origin 10° on both axes.
  const odesa=patch(20,3),shift=patch(21,4);
  for(const [sample,lat,lon,count] of [[odesa,46.42,30.5,26],[patch(5,5),37.78,-122.6,32],
    [patch(8,3),47.7,-92,271]]){
    let mixed=false;
    for(let i=0;i<count;i++){
      const x=lon+i/60;
      assert(Math.abs(sample(lat,x-1e-9)-sample(lat,x+1e-9))<2e-7);
      const value=sample(lat,x+.006);
      if(sample===odesa)assert(Math.abs(shift(lat,x+.006)-value)<1e-9);
      mixed||=value>1e-5&&value<.99999;
    }
    assert(mixed,'Transect must cross the coast');
  }
  const east=patch(35,1),west=patch(-1,1);
  for(let i=0;i<=600;i++){
    const lat=62+i/60;
    assert(Math.abs(east(lat,180)-west(lat,-180))<1e-9);
    assert(Math.abs(east(lat,180-1e-9)-west(lat,-180+1e-9))<2e-7);
    assert(Math.abs(east(lat-1e-9,180)-east(lat+1e-9,180))<2e-7);
  }
  assert.equal(patch(17,0,0,2)(90,0),0);
  assert.equal(patch(17,16,1198)(-90,0),1);
  console.log('OK — 1 arcminute city coast, islands, lakes, wrap and poles,',data.length,'bytes');
})().catch(error=>{console.error(error);process.exitCode=1});
