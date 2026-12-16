'use strict';
// Verify the worker payload, sampled glass and both terrain resolutions.
const assert=require('node:assert/strict');
const fs=require('node:fs'),Hive=require('../hive.js');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const {vertices,glass}=Function('Hive',read('cavern')+';return cavernMesh()')(Hive);
const width=Math.sqrt(glass.length/4);
assert(Number.isInteger(width)&&width<=512);
const pixel=t=>Math.floor((.5+t/(2*Hive.span))*width);
const at=(x,y,k)=>glass[4*(pixel(y)*width+pixel(x))+k];
let joints=0,belts=0;
for(const cell of Hive.cells){
  for(let k=0;k<2;k++)assert(Math.abs(at(cell.x,cell.y,k)-127.5)<5,'tilted crown');
  for(const [x,y] of cell.edge){
    assert(at(x,y,2)>200,'missing wall in distant basin');
    joints++;
  }
  for(const {rim} of cell.bands){
    for(const [x,y] of rim)assert(at(x,y,3)>145,'missing nested shelf');
    belts++;
  }
}
for(const radius of [Hive.firstRadius,Hive.secondRadius])for(let i=0;i<64;i++){
  const u=Math.cos(i*Math.PI/32),v=Math.sin(i*Math.PI/32),r=radius(u,v);
  assert(at(u*r,v*r,3)>145,'missing central shelf');
}
// Frozen basins should favour topographic lows on the upper plateau.
for(const step of [1,2]){
  let low=0,high=0,countLo=0,countHi=0;
  for(let j=60;j<92;j+=step)for(let i=0;i<448;i+=step){
    const k=8*(j*448+i),z=vertices[k+2],amount=2*(vertices[k+6]-j);
    assert(amount>=0&&amount<=1,'bad packed flow value');
    if(z<4.22){low+=amount;countLo++}
    if(z>4.26){high+=amount;countHi++}
  }
  assert(low/countLo>high/countHi+.18,'plateau ice detached from relief');
}
console.log('OK — distant colony atlas',width,'px,',joints,'contacts,',belts+2,'nested shelves');
