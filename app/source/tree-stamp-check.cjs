'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/../city-worker.js','utf8');
// Run the tile handler and its real planting, survey and transfer paths.
// Only the map decoder, canvas and building mesh need browser substitutes.
const worker={postMessage(data,transfer){this.data=data;this.transfer=transfer}};
Function('self','cityMesh',source.replace('self.onmessage=',`
  self.crownMask=crownMask;
  prepareTile=()=>({data:self.fixture,surface:self.fixture});
  raster=()=>({pixels:self.pixels});
  self.onmessage=`)+';cityWorker()')(worker,()=>new Float32Array());
worker.fixture={roads:[],rivers:[],buildings:[],areas:[],streets:[],labels:[]};
const {crownMask}=worker;
const root=[0,0,20,0],pine=[0,0,20,1];
const mapleMask=crownMask(root,255,512),pineMask=crownMask(pine,255,512);
for(const m of [mapleMask,pineMask]){
  assert.ok(m instanceof Uint8Array);
  assert.equal(m.length,256*256);
  assert.ok(m[0]>m[2]&&m[2]>m[4]&&m[4]>0);
  assert.equal(m[255],0); // no row wrap at the west edge
  assert.equal(m[10],0);
}
assert.ok(mapleMask[4]>pineMask[4]);
assert.deepEqual(crownMask([...root,...pine],255,512),crownMask([...pine,...root],255,512));
const tiny=crownMask([.5,.5,4,.9],2446,512);
assert.ok(tiny[127*256+127]>0&&tiny[127*256+127]<32);
assert.equal(tiny[127*256+127],tiny[128*256+128]);

async function tile(census,forest=false){
  const size=512,span=1000;
  worker.pixels=new Uint8ClampedArray(size*size*4);
  if(forest)for(let p=0;p<worker.pixels.length;p+=4)worker.pixels.set([66,102,71,128],p);
  await worker.onmessage({data:{id:1,z:14,x:2000,y:3000,size,span,census}});
  const {error,trees,crowns,pixels,contact}=worker.data;
  assert.equal(error,undefined);
  assert.equal(contact.some(Boolean),false);
  assert.equal(worker.data.counts.wild.length,32);
  assert(worker.data.counts.wild.every(row=>row===(forest?0:0xffffffff)));
  assert.equal(worker.transfer.includes(contact.buffer),true);
  if(!forest)assert.equal(pixels.some(Boolean),false);
  if(trees.length){
    assert.ok(worker.transfer.includes(crowns.buffer));
    assert.deepEqual(crowns,crownMask(trees,span,size));
    assert.ok(crowns.some(Boolean));
  }else{
    assert.equal(crowns,undefined);
    assert.ok(worker.transfer.every(buffer=>buffer instanceof ArrayBuffer));
  }
  return worker.data;
}
(async()=>{
  assert.equal((await tile()).trees.length,0);
  const measured=await tile(new Uint8Array([0,64,0,192,25]).buffer);
  assert.equal(measured.trees.length,4);
  assert.ok(measured.crowns[191*256+64]>0);
  assert.equal(measured.crowns[64*256+191],0);
  assert.ok((await tile(undefined,true)).trees.length>4);
  console.log('Tree crown stamps and transfer OK');
})();
