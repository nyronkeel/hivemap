'use strict';
// Exercise the real Terrarium upload and vertex-uniform path on a synthetic
// non-planar height field. No WebGL context, worker or network required.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../city-draw.js','utf8');
let now=500,eye,upload,allocated=0,stale,patched,solar,drift,shade,casts=0;
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
function resource(){allocated++;return {}}
function remove(){allocated--}
const gl=new Proxy({
  createTexture:resource,createBuffer:resource,createVertexArray:resource,createFramebuffer:resource,
  deleteTexture:remove,deleteBuffer:remove,deleteVertexArray:remove,deleteFramebuffer:remove,
  isContextLost:()=>false,getUniformLocation:(_,key)=>key,
  uniform4f:(key,...v)=>{
    if(key==='eye')eye=v;
    if(key==='solar')solar=v;
    if(key==='drift'){drift=v;casts++}
    if(key==='shadowMap')shade=v;
  },
  texSubImage3D:(...args)=>{if(args[5]===193)upload=args.at(-1)}
},{get:(obj,key)=>obj[key]??(()=>{})});
const pixels=new Uint8Array(192*192*4);
const sample=(x,y)=>((clamp(x,0,191)**2+clamp(y,0,191)*11)%513)-120.25;
for(let y=0;y<192;y++)for(let x=0;x<192;x++){
  const h=32768+sample(x,y),i=4*(192*y+x);
  pixels[i]=h>>8;pixels[i+1]=h&255;pixels[i+2]=h%1*256;pixels[i+3]=255;
}
const vertex=(x,y)=>(sample(x,y)+sample(x-1,y)+sample(x,y-1)+sample(x-1,y-1))/4;
function reference(u,v){
  u=clamp(u*64,0,192);v=clamp(v*64,0,192);
  const x=Math.floor(u),y=Math.floor(v),dx=u-x,dy=v-y;
  const a=vertex(x,y),b=vertex(x+1,y),c=vertex(x,y+1),d=vertex(x+1,y+1);
  return dx>=dy?a+(b-a)*dx+(d-b)*dy:a+(c-a)*dy+(d-c)*dx;
}
const options={districts:true,terrain:100,brightness:100,cityOnline:true,buildings:true,shading:true,
  lights:100,waves:80,glint:100,foam:60,waveTime:15};
const pose={a:0,s:1,c:0,flight:{lat:0,lon:0,D:140/2e7,scale:1,alt:1.75/2e7,x0:400,y0:300,
  x:1.5,y:1.5,left:0,top:0,ox:1.5,oy:1.5,m:[1000,0,0,1000],span:1000}};
const creation=vm.runInNewContext(source.slice(source.indexOf('function createDistricts'))+'\ncreateDistricts',{
  cityProgram:()=>({mesh:{},cast:{}}),createShaderBatch:()=>({ready:async()=>{}}),
  ...Function(fs.readFileSync(__dirname+'/../waves.js','utf8')+';return {setWater,setWaterOrigin}')(),
  navigator:{deviceMemory:4},performance:{now:()=>now},innerWidth:800,innerHeight:600,
  CityGeo:{frame:f=>f},dirty:false,requestAnimationFrame:()=>{},ease01:t=>clamp(t,0,1),RAD:Math.PI/180,clamp,
  cityStream:(_accept,_discard,heights,detail)=>({
    tiles:new Map(),reset(){},demReady:()=>true,demFailed:()=>false,issue:()=>'',
    update:()=>{if(!upload)heights(pixels)},
    refine(x,y,width){
      stale=()=>detail({x,y,span:1000,width},pixels,null);
      return true;
    }
  })
})(gl,{});
const draw=(lon=0)=>creation.draw(pose,options,{sun:{lat:0,lon}},2600);
async function test(){
  draw();await new Promise(resolve=>setImmediate(resolve));now+=120;draw();
  assert.equal(eye[3],0);stale();assert(creation.stats().street);
  now+=500;
  const points=[-.01,0,.001,.6125,.999,1,1.001,1.5,1.67,2.1,2.999,3,3.015];
  for(const x of points)for(const y of points){
    Object.assign(pose.flight,{ox:x,oy:y});draw();
    assert.equal(eye[3],1);
    assert(Math.abs(eye[2]-reference(x,y)-1.75)<1e-6);
    assert(Math.abs(creation.rise(x,y)-reference(x,y))<1e-6);
  }
  creation.tiles.set('centre',{x:1,y:1,born:1,blocks:{n:6,vao:{}},counts:{tallest:20,roads:1,buildings:1}});
  draw(45);assert(solar[0]>0&&drift[0]<0&&shade[3]>0);assert.equal(casts,1);
  draw(45);assert.equal(casts,1); // unchanged sun reuses the mask
  draw(-45);assert(solar[0]<0&&drift[0]>0);assert.equal(casts,2);
  options.buildings=false;draw(-45);assert.equal(shade[3],0);
  options.buildings=true;draw(180);assert.equal(shade[3],0);assert.equal(solar[3],1);
  options.lights=0;draw(180);assert.equal(solar[3],0);
  options.brightness=150;options.lights=100;draw(0);assert.equal(solar[3],0);
  patched=stale;
  options.cityOnline=false;pose.flight.D=900/2e7;draw();
  patched();assert(!creation.stats().street);
  // Both positions have the same snapped shadow bounds. Only the tree
  // draw distance changes, so the cached caster mask must be invalidated.
  options.woods=true;
  creation.tiles.set('edge',{slot:2,x:0,y:1,born:1,trees:{n:2,vao:{}},counts:{}});
  Object.assign(pose.flight,{x:1.69,y:1.5,ox:1.69,oy:1.5,span:2000});
  draw();assert.equal(drift[3],1);
  const withTrees=casts;
  draw();assert.equal(casts,withTrees);
  pose.flight.x=pose.flight.ox=1.71;
  draw();assert.equal(drift[3],0);assert.equal(casts,withTrees+1);
  pose.flight.x=pose.flight.ox=1.69;
  draw();assert.equal(drift[3],1);assert.equal(casts,withTrees+3);
  creation.stop();assert.equal(allocated,0);assert.equal(creation.rise(1,1),0);
  console.log('OK —',points.length**2,'camera heights, sun direction, shadows, lamps, stale street, GL release');
}
test().catch(error=>{console.error(error);process.exitCode=1});
