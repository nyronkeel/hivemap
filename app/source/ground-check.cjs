'use strict';
// Run with node source/ground-check.cjs. No GPU or network required.
const fs=require('node:fs'),assert=require('node:assert/strict');
const root=__dirname+'/../',Carto=require('../projection.js');
const read=f=>fs.readFileSync(root+f+'.js','utf8');
const lib=Function('Carto',[read('scene'),read('flight'),read('surface')].join('\n')+`
  const o={terrain:105},gpu=true,tiled=()=>true;
  heightAt=(x,y)=>.45+.23*Math.sin(x*114)*Math.cos(y*112);
  let innerWidth,innerHeight;
  return {screenToDisk,projectXY,terrainCamera,make(w,h,c,r){
    innerWidth=w;innerHeight=h;
    const a=RAD*c.tilt;
    const v=viewFrame(c,w*.42,r,w/2,h/2,Math.sin(a),Math.cos(a));
    v.r*=r;return v;
  }};
`)(Carto);
// A direct street link must keep its lens when no city data is available.
// Reconstruct the shader eye and horizontal field of view at two pixel ratios.
for(const [w,h,dpr,ratio] of [[1280,720,.75,Carto.OUTER_RATIO],[390,844,2,1]]){
  const [tx,ty]=Carto.xy(51.051639,13.739433);
  const v=lib.make(w,h,{tx,ty,yaw:-76,tilt:4,zoom:2**25},ratio);
  v.r*=dpr/ratio;
  assert.equal(lib.terrainCamera(v),v);
  const f=v.flight;
  f.y0-=35;
  for(const weight of [.5,1]){
    const tilt=(4-64*weight)*Math.PI/180,focal=w*.5/Math.tan(Math.PI/12);
    f.street={weight,tilt,focal,height:f.alt*2e7+(300-1.8)*weight};
    const view=lib.terrainCamera(v),p=view.flight;
    assert.notEqual(p,f);
    assert(Math.abs(p.tx+Math.sin(v.a)*view.c*p.D-f.ex)<1e-12);
    assert(Math.abs(p.ty+Math.cos(v.a)*view.c*p.D-f.ey)<1e-12);
    assert(Math.abs((p.z+view.s*p.D-f.floor)*2e7-f.street.height)<1e-7);
    assert(Math.abs(p.alt*2e7-f.street.height)<1e-7);
    assert(Math.abs(Math.atan2(view.s,view.c)-tilt)<1e-12);
    assert(Math.abs(view.r*ratio*p.D/dpr-((1-weight)*f.R*f.D+weight*focal))<1e-8);
    assert.equal(p.y0,h/2-35*(1-weight));
  }
}
let poses=0;
for(const [w,h] of [[1120,670],[375,812],[1920,1080]])
for(const ratio of [Carto.OUTER_RATIO,1])
for(const tilt of [4,12,30,75,90])
for(const yaw of [-135,-22,65,167]){
  let old=0;
  for(let i=12;i<=25;i+=.25){
    const v=lib.make(w,h,{tx:.243,ty:-.16,yaw,tilt,zoom:2**i},ratio);
    assert(v.r>old);old=v.r;
    assert(v.flight.alt*2e7>1.799999);
    if(i===25)assert(Math.abs(v.flight.alt*2e7-1.8)<1e-6);
    const [x,y]=lib.screenToDisk(v,w/2+21,h/2+30,true);
    const [u,s]=lib.projectXY(v,x,y);
    assert(Math.hypot(u-(w/2+21),s-(h/2+30))<.03);
    poses++;
  }
}
for(const name of ['ground','ground-shape']){
  const data=fs.readFileSync(root+'terrain/base/'+name+'.webp');
  assert.equal(data.subarray(8,12).toString(),'WEBP');
  assert.equal(data.readUInt32LE(4)+8,data.length,'truncated '+name);
  // Only the optional standalone build writes the file:// helpers.
  const helper='terrain/base/'+name;
  if(fs.existsSync(root+helper+'.js'))assert(read(helper).includes(data.toString('base64')));
}
async function testCache(width){
  const tasks=new Set(),pending=[],textures=new Set(),bindings=[];
  let closed=0,unit;
  const gl={TEXTURE0:0,isContextLost:()=>false,activeTexture:u=>unit=u,
    createTexture(){const tex={};textures.add(tex);return tex},
    deleteTexture(tex){assert(textures.delete(tex))},
    bindTexture(_,tex){bindings[unit]=tex},texStorage2D(){},texSubImage2D(){},
    texParameteri(){},generateMipmap(){}};
  const kit={gl,innerWidth:width,location:{protocol:'http:'},navigator:{deviceMemory:8},
    setTimeout(fn){tasks.add(fn);return fn},clearTimeout:fn=>tasks.delete(fn),
    requestAnimationFrame:()=>1,ease01:x=>Math.min(1,x),loadImage(src,w){
      assert.equal(w,width>700?2048:1024);
      return new Promise(resolve=>pending.push(()=>resolve({close(){closed++}})));
    }};
  const cache=Function(...Object.keys(kit),read('ground')+';return groundCache(gl,()=>{})')(...Object.values(kit));
  const bind=n=>cache.bind(n,'hive','day');
  bind(0);assert.equal(pending.length,0);
  bind(600);bind(600);assert.equal(pending.length,1);
  pending.shift()();await Promise.resolve();
  assert.equal(textures.size,1);assert.equal(pending.length,0);
  bind(4000);pending.shift()();await Promise.resolve();bind(5000);
  assert.equal(cache.stats().bytes,2*Math.floor((width>700?2048:1024)**2*16/3));
  assert.equal(textures.size,2);
  bind(0);bind(8000);assert.equal(tasks.size,0);
  bind(0);assert.equal(bindings[0],'day');assert.equal(bindings[15],'hive');
  tasks.forEach(fn=>fn());
  assert.equal(cache.stats().bytes,0);assert.equal(textures.size,0);
  bind(6000);assert.equal(pending.length,1);bind(0);pending.shift()();await Promise.resolve();
  assert.equal(textures.size,0);assert.equal(closed,3);assert.equal(pending.length,0);
}
(async()=>{
  await testCache(1120);await testCache(390);
  console.log('OK — '+poses+' near poses, eye clearance, picking, serial decode, cancellation, release and sampler restoration');
})().catch(err=>{console.error(err);process.exitCode=1});
