'use strict';
// Verify the actual triangles, including the final sector across the seam.
// Averaging normals can conceal folded faces and steep radial creases.
const assert=require('node:assert/strict');
const fs=require('node:fs'), Hive=require('../hive.js');
const src=fs.readFileSync(__dirname+'/../cavern.js','utf8');
const {vertices:p,indices,full}=Function('Hive',src+'; return cavernMesh()')(Hive);
const stride=448*8;
// The inner wall rises from the irregular outline, then widens without
// carrying the old vertical notches onto the top of the rock bridge.
let narrowest=Infinity,widest=0;
for(let i=0;i<448;i++){
  const distance=row=>Math.hypot(p[row*stride+i*8],p[row*stride+i*8+1]);
  const contact=Hive.perimeter[i]-distance(0);
  assert(contact>.04&&contact<.14,'rock does not meet the ice');
  const face=distance(24);
  narrowest=Math.min(narrowest,face);widest=Math.max(widest,face);
}
assert(widest-narrowest>1.25,'inner wall has lost its buttresses');
for(let k=stride;k<p.length;k+=8){
  const prev=k-stride;
  assert(Math.hypot(p[k],p[k+1])>Math.hypot(p[prev],p[prev+1]),'fold in the cave profile');
  if(k<55*stride)assert(p[k+2]>p[prev+2],'ledge dipping into the basin');
  if(k>=60*stride)assert(Math.abs(p[k+2]-4.24)<.11,'shelf detached from the neighbouring lips');
}
for(const [start,end] of [[0,full],[full,indices.length]]){
  let maxSlope=0;
  for(let t=start;t<end;t+=3){
    const a=indices[t]*8,b=indices[t+1]*8,c=indices[t+2]*8;
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2];
    const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
    const area=x*v-u*y;
    assert(area>0,'overturned triangle in the cave');
    if(Math.min(a,b,c)<56*stride)continue;
    maxSlope=Math.max(maxSlope,Math.hypot(y*w-z*v,z*u-x*w)/area);
  }
  assert(maxSlope<.10,'abrupt change of slope on the shelf');
  console.log((end-start)/3,'triangles, maximum shelf angle',
      (Math.atan(maxSlope)*180/Math.PI).toFixed(2),'degrees');
}
