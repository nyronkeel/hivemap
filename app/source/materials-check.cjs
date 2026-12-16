'use strict';
// Ensure both packaged versions contain the exact same single-channel GPU
// layer, with meaningful contrast and continuous wraps for every material.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=__dirname+'/../',jpg=fs.readFileSync(root+'terrain/base/materials.jpg');
const data=execFileSync('djpeg',['-grayscale','-pnm'],{input:jpg,maxBuffer:3<<20});
const header=Buffer.from('P5\n2048 1024\n255\n');
assert(data.subarray(0,header.length).equals(header));
const pixels=data.subarray(header.length);
assert.equal(pixels.length,2048*1024);
for(let id=0;id<8;id++){
 const origin=(id%4)*512+(id>>2)*512*2048;
 let sum=0,power=0,border=0,inner=0;
 for(let y=0;y<512;y++){
   const k=origin+2048*y;
   border+=Math.abs(pixels[k]-pixels[k+511])+Math.abs(pixels[origin+y]-pixels[origin+2048*511+y]);
   for(let x=0;x<512;x++){
     const v=pixels[k+x]-128;
     sum+=v;power+=v*v;
     if(x&&y)inner+=Math.abs(pixels[k+x]-pixels[k+x-1])+Math.abs(pixels[k+x]-pixels[k+x-2048]);
   }
 }
 assert(Math.abs(sum)/512**2<9&&power/512**2>260,'blank or biased swatch '+id);
 assert(border/512<1.6*inner/511**2,'edge discontinuity '+id);
}
const uri='data:image/jpeg;base64,'+jpg.toString('base64');
if(fs.existsSync(root+'materials-data.js'))assert(fs.readFileSync(root+'materials-data.js','utf8').includes(uri));
const bundle=root+'../HiveMap.html';
if(!fs.existsSync(bundle)){
 console.log('OK — 8 material swatches and wrap edges. Run source/build.py to also test the standalone build.');
 process.exit(0);
}
const stream=fs.createReadStream(bundle,{encoding:'utf8',highWaterMark:1<<19});
(async()=>{
 let text='',ok=false;
 for await(const part of stream){
   text+=part;
   if(text.includes(uri)){ok=true;break}
   text=text.slice(-uri.length);
 }
 assert(ok,'standalone build is stale');
 console.log('OK — 8 material swatches, wrap edges, all packages, '+jpg.length+' bytes');
})().catch(err=>{console.error(err);process.exitCode=1});
