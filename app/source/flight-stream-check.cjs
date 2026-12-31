'use strict';
// Exercise the startup reader without allocating any global image or GPU buffers.
const fs=require('node:fs'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
let strips=0,yields=0,clock=0,canvas;
function layer(w,rows,readable){
  assert(readable&&w*rows*4<=1048576);
  canvas={width:w};
  let source,offset;
  return {canvas,clearRect(){},drawImage(img,x,y){source=img;offset=y*w},
    getImageData(x,y,width,height){
      strips++;
      if(source.rgba)return {data:source.rgba.subarray(offset*4,(offset+width*height)*4)};
      const data=new Uint8ClampedArray(width*height*4);
      for(let i=0;i<width*height;i++)data[4*i]=source.pixels[offset+i];
      return {data};
    }};
}
const Hive=require('../hive.js'),{OUTER_RATIO}=require('../projection.js');
const {heightChannel,readElevation,o,glacierHeight,ridgesAt}=Function('layer','performance','yieldToInput','Hive','OUTER_RATIO',
  read('scene').split('function layer(')[0]+'const o={outer:false};\n'+read('flight')+'\n'+read('glacier')+
  '\nreturn {heightChannel,readElevation,o,glacierHeight,ridgesAt}')(layer,{now:()=>clock+=7},async()=>yields++,Hive,OUTER_RATIO);
(async()=>{
  const img={width:1024,height:523,pixels:Uint8Array.from({length:1024*523},(_,i)=>(i+i%27)%256)};
  assert.deepEqual(await heightChannel(img),img.pixels);
  assert.equal(strips,3);assert.equal(yields,2);assert.equal(canvas.width,1);
  const relief={width:2,height:2,pixels:[255,254,253,252]};
  const sample=await readElevation(relief,relief);
  assert.equal(sample(.25,0,0,0),253.5/255);
  assert.equal(sample(.25,0,0,-180),sample(.25,0,0,180));
  assert.equal(sample(1.3,0),0);
  o.outer=true;
  // Compare the compact ring with a direct bilinear sample of the
  // RGBA chart, including fractional alpha and empty ends of rows.
  const size=128,rgba=new Uint8ClampedArray(size*size*4);
  for(let y=5;y<size-5;y++)for(let x=10;x<size-11;x++){
    const k=4*(y*size+x);
    rgba.set([(x*17+y*3)%149,255,(y*11+x*3)%172,51+((x+7*y)%5)*51],k);
  }
  const ring=await readElevation(relief,relief,{width:size,height:size,rgba});
  function chart(u,v,channel){
    const x=(.5+.25*u)*size-.5,y=(.5+.25*v)*size-.5;
    const t=x%1,s=y%1,i=4*(Math.floor(y)*size+Math.floor(x))+channel;
    const row=k=>rgba[k]*(1-t)+rgba[k+4]*t;
    return (row(i)*(1-s)+row(i+size*4)*s)/255;
  }
  for(let i=0;i<360;i++){
    const t=i*Math.PI/180,u=Math.cos(t),v=Math.sin(t);
    const a=Hive.firstRadius(u,v)/OUTER_RATIO,b=Hive.secondRadius(u,v)/OUTER_RATIO;
    assert(Math.abs(sample(a*u,a*v)-glacierHeight(u,v))<1e-8,'first shelf elevation');
    assert(Math.abs(sample(b*u,b*v)-glacierHeight(.8*u-.6*v,.6*u+.8*v))<1e-8,'second shelf elevation');
    for(const r of [.807,.8081,.89,.999,1.001,1.039,1.65,1.8199,1.821]){
      const d=Hive.chartRadius(u,v,r)/OUTER_RATIO;
      const x=u*r,y=v*r;
      const mask=chart(x,y,0)-.37*chart(x,y,2);
      const h=Math.max(0,Math.min(1,(mask-.04)/.27));
      const weight=h*h*(3-2*h)*chart(x,y,3);
      const expected=r*r<=.653?sample(u*d,v*d):r>=1.82?0:
        weight*(.10+.28*ridgesAt(x/OUTER_RATIO,y/OUTER_RATIO));
      assert(Math.abs(ring(u*d,v*d)-expected)<1e-8,'outer elevation at '+[i,r]);
    }
  }
  o.outer=false;
  assert.equal(ring(1.01/OUTER_RATIO,0),0);
  const test=Function('gpu','o','enabled',read('street')+'\n'+
    'const RAD=Math.PI/180,innerWidth=640,goal={zoom:100},cam={tilt:4,zoom:100},maxZoom=()=>100,ease01=x=>Math.min(x,1);'+
    'const tiled=()=>enabled,v={flight:{alt:1.8/2e7}};'+
    'streetLens={pitch:10,height:18,field:90};streetFrame(v);return [streetLens,v.flight.street]');
  for(const [gpu,districts,tiled] of [[false,true,true],[true,false,true],[true,true,false]])
    assert.deepEqual(test(gpu,{districts},tiled),[null,undefined]);
  const [,lens]=test(true,{districts:true},true);
  assert(Math.abs(lens.height-18)<1e-8&&Math.abs(lens.focal-320)<1e-8);
  console.log('OK — chunked elevation, final partial strip, DEM sampling, 720 shelf and 3240 outer heights, street lens and fallback');
})().catch(err=>{console.error(err);process.exitCode=1});
