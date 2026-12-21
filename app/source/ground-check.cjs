'use strict';
// Run with node source/ground-check.cjs. No GPU or network required.
const fs=require('node:fs'),assert=require('node:assert/strict');
const root=__dirname+'/../',Carto=require('../projection.js');
const read=f=>fs.readFileSync(root+f+'.js','utf8');
const lib=Function('Carto',[read('scene'),read('flight'),read('cities'),read('surface')].join('\n')+`
  const o={terrain:105},gpu=true,tiled=()=>true;
  heightAt=(x,y)=>.45+.23*Math.sin(x*114)*Math.cos(y*112);
  let innerWidth,innerHeight;
  return {screenToDisk,projectXY,terrainCamera,terrainCeilings,coastFrame,make(w,h,c,r){
    innerWidth=w;innerHeight=h;
    const a=RAD*c.tilt;
    const v=viewFrame(c,w*.42,r,w/2,h/2,Math.sin(a),Math.cos(a));
    v.r*=r;return v;
  }};
`)(Carto);
function testTerrainCeilings(){
  const {terrainCeilings}=lib,TAU=2*Math.PI,metres=20000000,F=Math.fround;
  // Synthetic DEM with a single narrow peak at a time. Use the same byte at
  // all four overlapping 2x2 footprints, including the two 600-cell seams.
  const bytes=new Uint8Array(1200*1200*4),out=new Float32Array(3),atlas={atlas:true};
  function peak(x,y,h){
    const i=4*(1200*y+x);
    bytes[i]=bytes[i-3]=bytes[i-4798]=bytes[i-4801]=h;
  }
  function fixture(lat,lon){
    const [ex,ey]=Carto.xy(lat,lon),a=2.24,c=.99998,D=.003;
    const view={a,c,flight:{ex,ey,tx:ex-Math.sin(a)*c*D,ty:ey-Math.cos(a)*c*D,
      D,alt:740/metres,scale:350,gain:.00104}};
    const win=new Float32Array([(Math.round(18+lon/10)-1)/36,(Math.round(9-lat/10)-1)/18,1]);
    return {view,win};
  }
  // Round the shader eye and interpolate the two independently quantized
  // latitude rows. Sample both sides of the wrap and the four neighbours.
  function probe(view,win,distance,angle){
    const f=view.flight,run=F(F(view.c)*F(f.D));
    const x=F(F(F(f.tx)+F(Math.sin(F(view.a))*run))+F(distance/metres*Math.cos(angle)));
    const y=F(F(F(f.ty)+F(Math.cos(F(view.a))*run))+F(distance/metres*Math.sin(angle)));
    const u=F(F(Math.atan2(x,y)/TAU+.5)-win[0]);
    const r=F(Math.hypot(x,y))*1024,j=Math.floor(r);
    const row=k=>Math.round((90-Carto.latitude(k/1024))*65535/180);
    const v=F(F((row(j)*(1+j-r)+row(j+1)*(r-j))/65535)-win[1]);
    return [Math.floor(F((u-Math.floor(u))*21600)-.5),Math.floor(F(v*10800)-.5)];
  }
  for(const [lat,lon] of [[46,8],[40,10],[72,179.999],[72,-179.999],[27,0],[55,-160]]){
    const {view,win}=fixture(lat,lon);
    for(const [band,radius] of [1000,3000,8000].entries()){
      for(let i=0;i<16;i++){
        const [x,y]=probe(view,win,radius-.01,i*TAU/16);
        for(let dx=0;dx<2;dx++)for(let dy=0;dy<2;dy++){
          peak(x+dx,y+dy,211);
          terrainCeilings(out,bytes,win,view,atlas);
          assert(out[band]>=211/255*(1+.306*.049),'missed '+[lat,lon,band,i,x+dx,y+dy]);
          assert(out[0]<=out[1]&&out[1]<=out[2]);
          peak(x+dx,y+dy,0);
        }
      }
    }
  }
  const {view,win}=fixture(40,10);
  peak(600,600,221);
  terrainCeilings(out,bytes,win,view,atlas);
  assert(out[0]>221/255);
  peak(600,600,15);
  terrainCeilings(out,bytes,win,view,atlas);
  assert(out[2]>15/255&&out[2]<16/255,'previous peak retained after DEM update');
  function disabled(data,window,v=view,o=atlas){
    out.fill(1);
    terrainCeilings(out,data,window,v,o);
    assert.deepEqual([...out],[0,0,0],'must clear all stale bounds');
  }
  disabled(null,win);
  disabled(bytes,win,view,{atlas:false});
  disabled(bytes,fixture(40,60).win);
  disabled(bytes,[.527,.222,1]); // eye inside coarse/fine transition
  for(const lat of [12,83]){
    const off=fixture(lat,10);
    disabled(bytes,off.win,off.view);
  }
  for(const change of [{scale:31},{gain:0},{alt:99/metres}]){
    disabled(bytes,win,{...view,flight:{...view.flight,...change}});
  }
  disabled(new Uint8Array(64),win);
  console.log('OK — 1152 peak placements, wrapped longitude, seams, quantized latitude, DEM replacement and fallback');
}
testTerrainCeilings();
// The shoreline at a plant root must remain anchored while the observer
// moves. Exercise the same float upload and east/west wrap as the shaders.
{
  const axes=new Float32Array(8);
  for(const [lat,lon] of [[46.45,30.77],[45.0000003,35.0000003],[37.78,-122.4],[-33.91,18.42],[63,179.99999],[63,-179.99999]]){
    const [ex,ey]=Carto.xy(lat,lon);
    const x=Math.round(18+lon/10)-1,y=Math.round(9-lat/10)-1;
    lib.coastFrame(axes,{ex,ey},new Float32Array([x/36,y/18,2]));
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8,dx=500*Math.cos(a),dy=500*Math.sin(a);
      const u=ex+dx/2e7,v=ey+dy/2e7,phi=Carto.latitude(Math.hypot(u,v));
      const lambda=Carto.inverse(phi,Math.atan2(u,v)*180/Math.PI);
      const col=axes[4]+axes[6]+axes[0]*dx+axes[2]*dy,row=axes[5]+axes[7]+axes[1]*dx+axes[3]*dy;
      assert(Math.abs(col-((lambda+540-x*10)%360)*60)<.001);
      assert(Math.abs(row-(90-y*10-phi)*60)<.001);
    }
    // Both sides of a ten-degree window handover must preserve sub-cell
    // precision, even if the eye is only a few centimetres from a grid line.
    const shifted=new Float32Array(8);
    const shift=cell=>Math.abs(cell-600)>32?Math.sign(cell-600):0;
    const dx=shift(axes[4]),dy=shift(axes[5]);
    lib.coastFrame(shifted,{ex,ey},new Float32Array([(x+dx)/36,(y+dy)/18,2]));
    assert.equal(axes[4]-shifted[4],dx*600);
    assert.equal(axes[5]-shifted[5],dy*600);
    for(const k of [6,7])assert(Math.abs(axes[k]-shifted[k])<1e-7);
    lib.coastFrame(axes,{ex,ey},[x/36,y/18,1]);
    assert(axes.every(v=>v===0),'discard stale offsets without coast data');
  }
}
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
async function testCache(width,surfacePrefix=''){
  const tasks=new Set(),pending=[],textures=new Set(),bindings=[];
  let closed=0,unit,now=0;
  const gl={TEXTURE0:0,isContextLost:()=>false,activeTexture:u=>unit=u,
    createTexture(){const tex={};textures.add(tex);return tex},
    deleteTexture(tex){assert(textures.delete(tex))},
    bindTexture(_,tex){bindings[unit]=tex},texStorage2D(){},texSubImage2D(){},
    texParameteri(){},generateMipmap(){}};
  const kit={gl,surfacePrefix,innerWidth:width,location:{protocol:'http:'},navigator:{deviceMemory:8},performance:{now:()=>now},
    setTimeout(fn){tasks.add(fn);return fn},clearTimeout:fn=>tasks.delete(fn),
    requestAnimationFrame:()=>1,ease01:x=>Math.min(1,x),loadImage(src,w){
      assert(src.startsWith('terrain/'+surfacePrefix+'base/ground'));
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
  assert.equal(cache.stats().ready,false,'the detail textures are still fading in');
  now=370;bind(5000);
  assert.equal(cache.stats().ready,true);
  assert.equal(cache.stats().bytes,2*Math.floor((width>700?2048:1024)**2*16/3));
  assert.equal(textures.size,2);
  const weight=n=>{bind(n);return cache.blend(n,true)};
  assert.equal(weight(650),0);
  assert.equal(weight(1600),0);
  now+=160;assert.equal(weight(1600),.5);
  now+=160;assert.equal(weight(1600),1,'a steady pan uses one terrain pass');
  assert.equal(weight(1180),1);
  assert.equal(weight(800),1);
  now+=80;assert.equal(weight(800),.75);
  assert.equal(weight(1400),.75,'a reversal starts at the same blend');
  now+=330;assert.equal(weight(1400),1);
  assert.equal(cache.blend(1400,false),0,'never skip terrain before the local program is ready');
  assert.equal(weight(2300),.5,'quick descent has no late jump');
  assert.equal(weight(3000),1);
  assert.equal(weight(544),.5,'quick ascent has no late jump');
  bind(0);bind(8000);assert.equal(tasks.size,0);
  bind(0);assert.equal(bindings[0],'day');assert.equal(bindings[15],'hive');
  assert.equal(cache.stats().ready,false);
  tasks.forEach(fn=>fn());
  assert.equal(cache.stats().bytes,0);assert.equal(textures.size,0);
  bind(6000);assert.equal(pending.length,1);bind(0);pending.shift()();await Promise.resolve();
  assert.equal(textures.size,0);assert.equal(closed,3);assert.equal(pending.length,0);
}
(async()=>{
  await testCache(1120);await testCache(390,'generated/');
  console.log('OK — '+poses+' near poses, eye clearance, picking, serial decode, cancellation, release and sampler restoration');
})().catch(err=>{console.error(err);process.exitCode=1});
