'use strict';
// Run with node source/ground-check.cjs. No GPU or network required.
const fs=require('node:fs'),assert=require('node:assert/strict');
const root=__dirname+'/../',Carto=require('../projection.js');
const read=f=>fs.readFileSync(root+f+'.js','utf8');
const lib=Function('Carto',[read('scene'),read('flight'),read('cities'),read('surface')].join('\n')+`
  const o={terrain:105},gpu=true,tiled=()=>true;
  heightAt=(x,y)=>.45+.23*Math.sin(x*114)*Math.cos(y*112);
  let innerWidth,innerHeight;
  return {screenToDisk,projectXY,terrainCamera,terrainCeilings,centralFootprint,innerFlight,interiorRows,coastFrame,setTerrainMarch,terrainRaySteps,make(w,h,c,r){
    innerWidth=w;innerHeight=h;
    const a=RAD*c.tilt;
    const v=viewFrame(c,w*.42,r,w/2,h/2,Math.sin(a),Math.cos(a));
    v.r*=r;return v;
  }};
`)(Carto);
// The sample lattice must not jump past a narrow ridge when the camera
// starts or stops moving. Cover the entire 1,300 km terrain range, well
// beyond the grazing-ray fog cut-off at 160 km.
for(const quality of [.7,1,1.4]){
  let probes;
  for(const moving of [false,true]){
    const gl={uniform3f(slot,stride,growth,tolerance){
      assert.equal(tolerance,moving?.33:.10);
      const distances=[];
      let t=0;
      for(let i=0;i<lib.terrainRaySteps;i++){
        t+=stride;
        distances.push(t);
        stride*=growth;
      }
      assert(t>=.065);
      if(probes)assert.deepEqual(distances,probes);
      probes=distances;
    }};
    lib.setTerrainMarch(gl,null,quality,moving);
    assert(probes);
  }
}
// Match the float operations in rayGap. The early result need not have
// the same magnitude, but a zero is a distinct hit on the sea plane.
function testRaySign(){
  const f=Math.fround;
  const mix=(a,b,w)=>f(f(a*f(1-w))+f(b*w));
  const ripples=[-.48*13.14,-2,0,3,.52*13.14].map(f);
  let positive=0,negative=0,zeros=0,ambiguous=0;
  function check(w,gap,alt,drop,rise,strength,eye,sample){
    const level=f(alt+drop);
    const displaced=f(rise+f(strength*f(sample-eye)));
    const exact=mix(gap,f(level-displaced),w);
    const centre=mix(gap,f(f(level-rise)+f(strength*eye)),w);
    const radius=f(f(f(6.84)*strength)*w);
    const pad=f(f(.000004)*f(Math.abs(gap)+Math.abs(alt)));
    const bound=f(f(radius+f(.01))+pad);
    const skip=w>0&&strength>0&&Math.abs(centre)>bound;
    if(exact===0){
      zeros++;
      assert(!skip,'an exact hit must evaluate the ripple');
    }else if(skip){
      assert.equal(Math.sign(centre),Math.sign(exact));
      if(exact>0)positive++;else negative++;
    }else if(w>0&&strength>0)ambiguous++;
  }
  for(const w of [0,1e-6,.08,.5,.92,.999999,1].map(f)){
    // Both local and blended exact hits, including negative slopes.
    check(w,0,100,-120,-20,2,-2,-2);
    check(w,0,100,-120,-30,2,-2,3);
    check(w,-50,100,-70,-20,2,3,3);
    for(const strength of [0,.001,.74,3.74].map(f))for(const eye of ripples)for(const sample of ripples){
      for(const [alt,drop,rise] of [[1.8,-1.7,-.1],[145,-155,40],[1850,-1490,350],[64000,80,-125]]){
        // Bracket cancellation between terrain and the local plane on
        // both sides of the possible ripple displacement.
        const centre=alt+drop-rise+strength*eye;
        const cancel=w<1?-w*centre/(1-w):0;
        for(const gap of [-22000,0,22000,cancel,cancel-6.84*strength,cancel+6.84*strength])
          check(w,f(gap),f(alt),f(drop),f(rise),strength,eye,sample);
      }
    }
  }
  assert(positive&&negative&&zeros&&ambiguous);
}
testRaySign();
function testCentralFootprint(){
  const F=Math.fround;
  // Bracket the last safe target for a ray fired radially outward.
  // Cover the minimum ray length, the 9D cap, the
  // tilted eye offset and a nadir view with no horizontal offset.
  for(const [D,c,limit] of [[.0001,1,.7609],[.03,.8,.532],[.072,0,.178]]){
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8,x=Math.sin(a),y=Math.cos(a);
      const view=r=>({a,c,flight:{tx:r*x,ty:r*y,D}});
      const v=view(limit-.00001);
      assert(lib.centralFootprint(v),'safe chart should not require the rim');
      assert(!lib.centralFootprint(view(limit+.00001)),'keep the float safety margin');
      const lower=.063+Math.abs(c*D)+Math.max(.065,9*D);
      assert(!lib.centralFootprint(view(lower-.00001),true),'polar insert must use the full trace');
      assert(!lib.centralFootprint(view(limit+.00001),true),'ice belt must use the full trace');
      assert.equal(lib.centralFootprint(v,true),lower<limit,'require the entire segment inside the band');
      // Reconstruct the vertex shader eye and the envelope of possible
      // hits in float precision. The rim starts warping at .835 radii.
      const f=v.flight,reach=F(Math.max(F(.065),F(F(D)*9)));
      const offset=F(F(c)*F(D));
      const ex=F(F(f.tx)+F(F(Math.sin(F(a)))*offset));
      const ey=F(F(f.ty)+F(F(Math.cos(F(a)))*offset));
      for(let j=0;j<16;j++){
        const angle=j*Math.PI/8;
        const u=F(ex+F(reach*F(Math.sin(angle))));
        const w=F(ey+F(reach*F(Math.cos(angle))));
        assert(Math.hypot(u,w)<.835,'chart-only ray can reach the warped rim');
      }
    }
  }
  assert(!lib.centralFootprint({a:0,c:1,flight:{tx:0,ty:0,D:.09}}),
    'a distant grazing view can leave the chart even when targeting the pole');
}
testCentralFootprint();
function testInnerFlight(){
  const w=392,h=800,R=w*12;
  for(const ratio of [Carto.OUTER_RATIO,1]){
    function view(tx,ty,tilt){
      const v=lib.make(w,h,{tx,ty,yaw:0,tilt,zoom:R/(w*.42*ratio)},ratio);
      v.flight.z=0;
      return v;
    }
    // At nadir the sea plane has a known CSS radius R. Put exactly one
    // off-axis corner just inside or outside the chart, in each quadrant.
    for(const dpr of [.75,2])for(const sx of [-1,1])for(const sy of [-1,1]){
      const canvas={width:w*dpr,height:h*dpr},x0=w*.37,y0=h*.42;
      const dx=((sx>0?w:0)-x0)/R,dy=((sy>0?h:0)-y0)/R;
      for(const edge of [.8259,.8261]){
        const v=view(sx*edge*Math.SQRT1_2-dx,sy*edge*Math.SQRT1_2-dy,90);
        Object.assign(v.flight,{x0,y0});
        v.r*=dpr/ratio;
        assert(!lib.centralFootprint(v),'the ray cap alone reaches the rim');
        assert.equal(lib.innerFlight(v,canvas),edge<.826,
          `off-axis corner ${sx},${sy} at ${edge}, DPR ${dpr}, ratio ${ratio}`);
      }
    }
    const canvas={width:w,height:h};
    const inward=view(0,.72,40);
    // All four sea hits are safe, yet the elevated eye is outside. A
    // nearer ridge can still intercept the ray before it enters the chart.
    for(const x of [0,w])for(const y of [0,h])
      assert(Math.hypot(...lib.screenToDisk(inward,x,y,false,0))<.826);
    inward.r/=ratio;
    assert(!lib.innerFlight(inward,canvas),'the eye must also be inside');
    const low=view(0,0,4);
    low.r/=ratio;
    assert(!lib.innerFlight(low,canvas),'sky-facing corners have no sea hit');
    const safe=view(0,0,60);
    safe.r/=ratio;
    assert(lib.innerFlight(safe,canvas),'a downward view can use the inland pass');
    for(const patch of [{street:{}},{blend:0},{z:-.001}])
      assert(!lib.innerFlight({...safe,flight:{...safe.flight,...patch}},canvas));
  }
}
testInnerFlight();
// Independently trace the vertex shader's off-axis rays. Include partial
// tiles, odd frame sizes, and views whose corners straddle the pole.
function testInteriorRows(){
  const cases=new Set();
  for(const [w,h] of [[391,803],[1280,720]])for(const ratio of [Carto.OUTER_RATIO,1]){
    const canvas={width:Math.round(w*1.25),height:Math.round(h*1.25)};
    for(const tilt of [8,30,48,90])for(const yaw of [0,45,180,270])
    for(const tx of [0,.18,.51,.79])for(const scale of [2,6,32,128]){
      const zoom=scale*Math.min(w,h)/(w*.42*ratio);
      const v=lib.make(w,h,{tx,ty:.03,tilt,yaw,zoom},ratio),f=v.flight;
      v.r*=canvas.width/w/ratio;
      f.x0=w*.41;f.y0=h*.57;
      const sa=Math.sin(v.a),ca=Math.cos(v.a);
      for(const exclude of [false,true]){
        const rows=lib.interiorRows(v,canvas,exclude);
        cases.add(rows===0?'empty':rows===canvas.height?'full':'partial');
        if(rows!==canvas.height)assert.equal(rows%16,0);
        if(!rows)continue;
        const focal=v.r*ratio*f.D;
        for(const x of [0,.25,.5,.75,1])for(const y of [0,.5,1]){
          const dx=(x*canvas.width-f.x0*canvas.width/w)/focal;
          const dy=(canvas.height-rows*y-f.y0*canvas.height/h)/focal;
          const down=v.s+v.c*dy;
          assert(down>0);
          const sea=(f.z+v.s*f.D)/down;
          for(const d of [0,.25,.5,.75,1]){
            const u=f.ex+sea*d*(ca*dx+sa*(v.s*dy-v.c));
            const b=f.ey+sea*d*(-sa*dx+ca*(v.s*dy-v.c));
            assert(Math.hypot(u,b)<.826);
            if(exclude)assert(Math.hypot(u,b)>.063);
          }
        }
      }
    }
  }
  assert.deepEqual(cases,new Set(['empty','partial','full']));
}
testInteriorRows();
// A low advertised core count does not mean the driver will compile
// in parallel with a draw. Exercise the actual startup dispatch.
function testDescentWarmup(){
  const source=read('surface');
  function section(first,last){
    const start=source.indexOf(first),end=source.indexOf(last,start);
    assert(start>=0&&end>start,'missing warmup section from '+first+' to '+last);
    return source.slice(start,end);
  }
  const dispatch=Function('state',`
    const {cores=1,compact=false,reduced=false,small=true,sharedMarch=true,khr=true,city=false}=state;
    const navigator={hardwareConcurrency:cores,deviceMemory:8},gl={getExtension:()=>khr};
    const calls=[],draw={},starting=true,requestPass=name=>calls.push(name),program={};
    const createMeadow=(_gl,_main,preload)=>{if(preload)calls.push('meadow')};
    const districts={warm:()=>calls.push('districts')},prepareCity=city?()=>calls.push('prime'):null;
    ${section('const canQueue=','const dayTexture=')}
    ${section('draw.terrainLinks=0;','let loaded=false,plateReady=')}
    return calls;
  `);
  for(const cores of [1,2,4,8])for(const small of [true,false]){
    assert.deepEqual(dispatch({cores,small}),['center','ground','districts','meadow']);
  }
  for(const state of [{compact:true},{khr:false},{reduced:true},{sharedMarch:false}])
    assert.deepEqual(dispatch(state),[]);
  assert.deepEqual(dispatch({city:true}),['ground','districts','prime']);
  assert.deepEqual(dispatch({small:false,cores:4,reduced:true}),['center','ground','districts']);
  assert.deepEqual(dispatch({small:false,cores:4,city:true}),['center','ground','districts','prime']);
  assert.deepEqual(dispatch({small:false,cores:4,sharedMarch:false}),['flight','ground','districts']);
  const trees=Function('scale','altitude','state',`
    const o={woods:true,moving:true,approach:{alt:145/2e7},...state};
    const v={flight:{alt:altitude/2e7}},foliageCache=new WeakMap(),gl={};
    let foliageIdle=0,count=0;
    const prepareFoliage=()=>count++;
    ${section('const landing=o.moving','if(o.streetOnly||v.flight.scale<=4)')}
    return count;
  `);
  assert.equal(trees(31,500000),0);
  assert.equal(trees(32,500000),1);
  for(const state of [{moving:false},{woods:false},{approach:null},{approach:{alt:2500/2e7}}])
    assert.equal(trees(640,15000,state),0);
  assert.equal(trees(60000,145,{moving:false,approach:null}),1);
}
testDescentWarmup();
// Exercise the draw loop's link decisions with a cold travel cache. A
// redundant link on the first drag can block the GPU queue for seconds.
function testRegionalLinks(){
  const source=read('surface');
  const select=Function('state',`
    const {inside=true,center=null,detail=null,transit=null,sharedMarch=true,
      transitPass=true,surveyRay=false,lens=24,splitAir=true}=state;
    const surveyHit={},mix=0,scale=133,started=new Set(state.started),failedPasses=new Set(state.failed);
    const requested=[],requestPass=name=>requested.push(name),innerFlight=()=>false,v={},canvas={};
    ${source.slice(source.indexOf('const reuse=surveyRay'),source.indexOf('const cityMask=urbanCoverage'))}
    return requested;
  `);
  for(const surveyRay of [false,true]){
    const pose={surveyRay,center:{}};
    assert.deepEqual(select(pose),[],'first turn over an already drawn region');
    const outside={...pose,inside:false};
    assert.deepEqual(select(outside),[],'survey and center share the first hit on zoom out');
    assert.deepEqual(select({...outside,transitPass:false}),[],'no second link on release');
    assert.deepEqual(select({...outside,transit:{inland:true}}),[],'inland does not cover the rim');
    assert.deepEqual(select({...outside,splitAir:false}),['flight'],'fallback needs the full plate');
    assert.deepEqual(select({...outside,splitAir:false,transit:{inland:true}}),['flight']);
    assert.deepEqual(select({...outside,splitAir:false,transitPass:false}),['detail']);
    assert.deepEqual(select({...outside,sharedMarch:false,surveyRay:false}),['flight']);
    assert.deepEqual(select({...pose,inside:false,detail:{},splitAir:false}),[]);
    assert.deepEqual(select({surveyRay}),[surveyRay?'inland':'flight'],'cold descent');
    const pending={surveyRay,started:['center'],inside:false};
    assert.deepEqual(select(pending),[],'first drag while the center is still linking');
    assert.deepEqual(select({...pending,failed:['center']}),['flight'],'a failed link must allow recovery');
    assert.deepEqual(select({...pending,splitAir:false}),['flight'],'no shared rim after target failure');
    assert.deepEqual(select({surveyRay,transit:{},transitPass:false}),['center'],'refine after motion');
  }
}
testRegionalLinks();
function testTerrainCeilings(){
  const {terrainCeilings}=lib,TAU=2*Math.PI,metres=20000000,F=Math.fround;
  // Synthetic DEM with a single narrow peak at a time. Use the same byte at
  // all four overlapping 2x2 footprints, including the two 600-cell seams.
  const bytes=new Uint8Array(1200*1200*4),out=new Float32Array(4),atlas={atlas:true};
  let placements=0;
  function peak(x,y,h){
    const i=4*(1200*y+x);
    bytes[i]=bytes[i-3]=bytes[i-4798]=bytes[i-4801]=h;
  }
  function fixture(lat,lon){
    const [ex,ey]=Carto.xy(lat,lon),a=2.24,c=.99998,D=.003;
    const view={a,c,flight:{ex,ey,tx:ex-Math.sin(a)*c*D,ty:ey-Math.cos(a)*c*D,
      D,alt:740/metres,scale:350,gain:.00104}};
    const win=new Float32Array([(Math.round(18+lon/10)-1)/36,(Math.round(9-lat/10)-1)/18,1,1]);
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
    const radii=[1000,3000,8000];
    if(lat===40||lat===46)radii.push(48000);
    for(const [band,radius] of radii.entries()){
      checkCircle(band,radius);
      if(band===3){
        // A ray descending to sea level over 48 km of slant range
        // traverses a smaller disc. Check off-axis peaks along it too.
        for(const drop of [22000,45000]){
          checkCircle(band,Math.sqrt(radius*radius-drop*drop));
        }
      }
    }
    if(lat===40||lat===46){
      for(const drop of [32000,32100,90000,191900,192000]){
        view.flight.alt=drop/metres;
        const reach=terrainCeilings(out,bytes,win,view,atlas);
        assert.equal(reach,drop>32000&&drop<192000?192000:48000);
        checkCircle(3,reach);
        if(drop<reach)checkCircle(3,Math.sqrt(reach*reach-drop*drop));
      }
    }
    function checkCircle(band,radius){
      for(let i=0;i<16;i++){
        const [x,y]=probe(view,win,radius-.01,i*TAU/16);
        for(let dx=0;dx<2;dx++)for(let dy=0;dy<2;dy++){
          placements++;
          peak(x+dx,y+dy,211);
          terrainCeilings(out,bytes,win,view,atlas);
          assert(out[band]>=211/255*(1+.306*.049),'missed '+[lat,lon,band,i,x+dx,y+dy]);
          assert(out[0]<=out[1]&&out[1]<=out[2]);
          if(band===3)assert(out[2]<=out[3]);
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
  // A stale peak must never shorten the search after a window change.
  const cache={};
  terrainCeilings(out,bytes,win,view,atlas,null,cache);
  assert(out[3]>15/255&&out[3]<16/255);
  assert(!cache.blocks,'a low approach must not build the block index');
  const old=out[3];
  terrainCeilings(out,bytes,win,view,atlas,null,cache);
  assert.equal(out[3],old);
  const copy=bytes.slice();
  copy[4*(1200*600+629)]=238;
  terrainCeilings(out,copy,win,view,atlas,null,cache);
  assert(out[3]>=238/255&&out[2]===old);
  terrainCeilings(out,copy,win,view,atlas,[.35,0],cache);
  assert(out[2]>0&&out[3]===0,'edge only disables the far band');
  view.flight.alt=64000/metres;
  const partial=terrainCeilings(out,copy,win,view,atlas,[.30,0],cache);
  assert(partial>=48000&&partial<192000,'respect the previous DEM window during a shift');
  // The 192 km square at 40° has a radius of 134 posts. Slide each
  // edge past a peak, then cross all block alignments with a warm cache.
  const reference=new Float32Array(4);
  function compare(dx,dy,expected){
    const window=[.5+10/360-(601+dx)/21600,50/180-(601+dy)/10800,1,1];
    const reach=terrainCeilings(reference,bytes,window,view,atlas);
    assert.equal(reach,192000);
    assert.equal(terrainCeilings(out,bytes,window,view,atlas,null,cache),reach);
    assert.deepEqual(out,reference,'cached maxima differ at '+[dx,dy]);
    assert.equal(out[3],F(expected*(1.016/255)));
  }
  peak(600,600,255);
  for(let i=0;i<16;i++)compare(i,15-i,255);
  for(const sign of [-1,1])for(const d of [134,135]){
    compare(sign*d,0,d===134?255:0);
    compare(0,sign*d,d===134?255:0);
  }
  // setHeight invalidates the existing cache even on a reused byte array.
  peak(600,600,0);
  cache.dem=null;
  compare(0,0,0);
  compare(1,1,0);
  terrainCeilings(out,copy,win,view,atlas,null,cache);
  assert.equal(out[3],F(238*(1.016/255)),'replacement must discard cached empty blocks');
  function disabled(data,window,v=view,o=atlas,shift){
    out.fill(1);
    terrainCeilings(out,data,window,v,o,shift);
    assert.deepEqual([...out],[0,0,0,0],'must clear all stale bounds');
  }
  disabled(null,win);
  for(const shift of [[.5,0],[-.5,0],[0,.5],[0,-.5]])disabled(bytes,win,view,atlas,shift);
  disabled(bytes,[win[0],win[1],1,.999]); // coarse terrain can still exceed this DEM
  disabled(bytes,win,view,{atlas:false});
  disabled(bytes,fixture(40,60).win);
  disabled(bytes,[.527,.222,1]); // eye inside coarse/fine transition
  for(const lat of [12,83]){
    const off=fixture(lat,10);
    disabled(bytes,off.win,off.view);
  }
  for(const change of [{scale:31},{gain:0}]){
    disabled(bytes,win,{...view,flight:{...view.flight,...change}});
  }
  disabled(new Uint8Array(64),win);
  console.log('OK — '+placements+' peak placements, wrapped longitude, seams, quantized latitude, DEM replacement and fallback');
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
// Reuse a single pair across resolution changes. Neither an allocation
// failure nor an interrupted idle release may steal another pass's target.
function testAirTarget(march){
  const bindings=[],textures=new Set(),buffers=new Set(),pending=new Set(),ocean={};
  let unit,frame,attachments,allocations=0,valid=true;
  const gl={
    drawingBufferWidth:753,drawingBufferHeight:413,TEXTURE0:0,FRAMEBUFFER_COMPLETE:1,
    activeTexture:i=>unit=i,bindTexture:(_,tex)=>bindings[unit]=tex,
    createTexture(){const tex={};textures.add(tex);return tex},
    deleteTexture(tex){assert(textures.delete(tex))},
    createFramebuffer(){allocations++;const fb={};buffers.add(fb);return fb},
    bindFramebuffer:(_,next)=>frame=next,deleteFramebuffer(fb){assert(buffers.delete(fb))},
    COLOR_ATTACHMENT0:0,COLOR_ATTACHMENT1:1,
    texParameteri(){},texStorage2D(){},framebufferTexture2D(){},
    drawBuffers(ids){assert(buffers.has(frame));attachments=ids},
    checkFramebufferStatus:()=>Number(valid||march&&buffers.size===1)
  };
  const make=Function('setTimeout','clearTimeout',read('surface')+';return airTarget')(
    fn=>{pending.add(fn);return fn},fn=>pending.delete(fn));
  const target=make(gl,march);
  assert(target.prepare('urban',ocean));assert.equal(frame,ocean);
  assert.equal(target.bytes,768*448*(march?16:12));
  assert.equal(bindings[3],'urban');
  let hit;
  if(march){
    assert(target.trace([1,2,3]));hit=frame;
    assert(buffers.has(hit));
    target.sample();assert(textures.has(bindings[16]));
    assert(!target.trace([1,2,3]),'identical camera and relief reuse the full hit buffer');
    assert(target.trace([1,2,3.00000001]),'even a subpixel move needs a new trace');
    target.invalidate();
    assert(target.trace([1,2,3.00000001]),'new terrain at the same origin invalidates hits');
    assert(target.trace(null)&&target.trace(null),'partial draws never reuse hits');
    assert(target.trace([1,2,3.00000001]),'a partial draw invalidates the previous full trace');
  }
  target.begin();assert(buffers.has(frame)&&frame!==hit);
  assert.deepEqual(attachments,[0,1]);
  if(march){
    target.colorOnly();assert.deepEqual(attachments,[0]);
    target.read(ocean,true);assert.equal(frame,ocean);
    assert.equal(bindings[8],bindings[16],'the shared ray covers the entire image');
    assert.deepEqual(attachments,[0,1],'restore both targets before drawing water');
    target.end('urban','atlas');
    target.begin();
  }
  target.read(ocean);assert.equal(frame,ocean);
  assert(textures.has(bindings[3])&&textures.has(bindings[8])&&bindings[3]!==bindings[8]);
  if(march)assert(bindings[16]!==bindings[3]&&bindings[16]!==bindings[8]);
  target.end('urban','atlas');
  assert.equal(bindings[3],'urban');assert.equal(bindings[8],'atlas');
  target.idle();target.idle();assert.equal(pending.size,1);
  gl.drawingBufferWidth=677;
  assert(target.prepare('urban',ocean));assert.equal(pending.size,0);assert.equal(allocations,march?2:1);
  gl.drawingBufferWidth=900;valid=false;
  assert(!target.prepare('urban',ocean));assert.equal(frame,ocean);
  assert.equal(target.bytes,0);assert.equal(textures.size,0);assert.equal(buffers.size,0);
  valid=true;assert(target.prepare('urban',null));assert.equal(frame,null);
  if(march)assert(target.trace([1,2,3.00000001]),'new buffers cannot contain a prior trace');
  target.idle();pending.forEach(fn=>fn());
  assert.equal(target.bytes,0);assert.equal(textures.size,0);assert.equal(buffers.size,0);
}
testAirTarget(false);testAirTarget(true);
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
  assert(!cache.needsProgram(512,{scale:8000}));
  assert(!cache.needsProgram(546),'a shallow cloud flight does not need ground shaders');
  assert(!cache.needsProgram(600,{scale:900}));
  assert(cache.needsProgram(600,{scale:1280}),'a known descent keeps its head start');
  assert(cache.needsProgram(1024),'continuous zoom prepares before the first blend');
  assert(cache.needsProgram(8000),'direct ground view');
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
  const approach=n=>cache.bind(n,'hive','day',8000);
  approach(1);
  for(let i=0;i<2;i++){
    assert.equal(pending.length,1,'load approach textures serially');
    pending.shift()();await Promise.resolve();
  }
  now+=370;
  approach(250);
  assert.equal(bindings[0],'day');assert.equal(bindings[15],'hive');
  assert.equal(cache.stats().ready,false);
  assert.equal(bind(320)[0].amount,1,'the first visible ground sample uses the resident texture');
  assert.equal(bindings[0],'day');
  bind(3400);assert(cache.stats().ready);assert.equal(pending.length,0);
  bind(0);tasks.forEach(fn=>fn());
  assert.equal(textures.size,0);
}
// The same atlas is shared by the district and rural passes. Dropping a
// context while decoding cannot upload old foliage into its replacement.
async function meadowWarmup(){
  const src=read('meadow');
  const gl={isContextLost:()=>false,getUniformLocation:()=>0};
  const flight={blend:1,gain:1,floor:.03,alt:10/2e7};
  for(const failures of [0,1,2]){
    let attempts=0,warnings=0;
    const create=Function('createShaderBatch','meadowProgram','console',
      src.slice(src.indexOf('function createMeadow('))+';let dirty=false;return createMeadow;')(
      ()=>({async ready(){if(++attempts<=failures)throw Error('compile')}}),
      ()=>({}),{warn:()=>warnings++});
    const meadow=create(gl,{},true);
    const visible=()=>meadow.visible(flight,[{texture:{}}],true);
    assert.equal(visible(),false,'reuse the in-flight compilation');
    await new Promise(setImmediate);
    assert.equal(attempts,1);
    assert.equal(visible(),failures===0);
    await new Promise(setImmediate);
    for(let i=0;i<5;i++)assert.equal(visible(),failures<2);
    assert.equal(attempts,failures?2:1,'at most one demand retry');
    assert.equal(warnings,failures);
  }
}
function testTrees(){
  const THREE=Function(read('vendor/three')+';return THREE')();
  const data=Function('globalThis',read('terrain/base/tree-models')+';return globalThis.hiveTrees')({});
  const calls=[];
  function render(gl,g){
    calls.push({tri:g.index.count/3,count:g.instanceCount,version:g.attributes.pos.version});
  }
  const {treeBatches,treeZones,urbanGround,woodlandRoots,groveTiles}=Function('THREE','renderMapMesh',
    read('forest')+'\n'+read('meadow')+';return {treeBatches,treeZones,urbanGround,woodlandRoots,groveTiles}')(THREE,render);
  assert.match(data.atlas,/^data:image\/webp;base64,/);
  for(const species of data.models){
    const far=Buffer.from(species.at(-1).vertices,'base64');
    let up=0;
    for(let i=0;i<far.length;i+=14){
      // The top projection must follow the canopy above the horizontal
      // mid-plane. Four vertices on the side profiles alone cannot do it.
      if(far[i+9]&&far.readInt16LE(i+4)>32767*.72&&far.readInt8(i+8)>0)up++;
    }
    assert(up>4,'distant crowns need a raised upper surface');
  }
  const model=treeBatches({isContextLost:()=>true},data,null);
  assert(model.bytes<24*1024**2);
  function frame(){
    calls.length=0;
    for(const seed of [.25,.75])for(const d of [5,40,155]){
      model.plant(null,.5,.75,12,seed,d*d,550);
    }
    model.finish(null);
    return calls.map(c=>c.version);
  }
  const versions=frame();
  assert.equal(versions.length,6);
  assert.deepEqual(frame(),versions,'no upload when the roots are unchanged');
  for(let i=0;i<2;i++)assert(calls[i].tri>calls[i+2].tri&&calls[i+2].tri>calls[i+4].tri);
  calls.length=0;
  for(let i=0;i<260;i++)model.plant(null,i,0,9,.25,1,550);
  model.finish(null);
  assert.deepEqual(calls.map(c=>c.count),[128,128,4]);
  model.dispose();
  const grove=new Float32Array([.9,.05,12,.2,.01,.05,13,.4,.02,.05,8,.6,1,1,7,.9]);
  const {zones,sorted}=treeZones(grove,1024);
  assert.deepEqual(zones.map(z=>z.h),[13,12,7]);
  assert(zones.every(z=>z.roots.buffer===sorted.buffer));
  assert.deepEqual(sorted.slice(0,8),grove.slice(4,12));
  const mask=new Uint32Array(32),holes=new Array(25).fill(mask);
  const pages=new Float32Array(50).fill(1);
  const blocked=urbanGround({m:[0,-100,100,0],ox:1.5,oy:1.5},pages,holes);
  assert(blocked(0,0));mask[15]=1<<16;
  assert(!blocked(0,0),'include the adjacent texel in the bilinear footprint');
  assert(blocked(32,0));pages[2*17+1]=.9;
  assert(!blocked(32,0),'partial district coverage still allows rural trees');
  const around=rx=>{
    const tiles=new Float32Array(4*81),roots=new Float32Array(81*196*4);
    const count=groveTiles(tiles,rx,0,.2,.98,2,false);
    const n=woodlandRoots(roots,tiles,count,517,144,2,rx,0,.98,.2,1);
    const near=[];
    for(let i=0;i<n;i+=4)if(Math.hypot(roots[i],roots[i+1])<70)near.push(...roots.subarray(i,i+4));
    return near;
  };
  const front=around(1);
  assert(front.length>100);
  assert.deepEqual(front,around(-1),'turning around cannot reseed nearby trees');
}
async function woodland(){
  const pending=[],listeners=new Map(),textures=new Set(),params=new Map();
  const frames=new Map(),uploads=[],signals=[],tick=()=>new Promise(setImmediate);
  let closed=0,filtered=0,allocated=0,serial=0;
  const resource=read('resources');
  const loader=Function('fetch','createImageBitmap','Image','location',
    resource.slice(resource.indexOf('async function loadImage('),resource.indexOf('// Keep the colour and elevation'))+
    'return loadImage;');
  const location={protocol:'http:'};
  async function fetch(url,{signal}){
    assert.equal(url,'trees');
    signals.push(signal);
    return {ok:true,blob:async()=>url};
  }
  function bitmap(blob,{resizeWidth:width,resizeHeight:height,premultiplyAlpha}){
    assert.deepEqual([blob,width,height,premultiplyAlpha],['trees',2048,2048,'premultiply']);
    return new Promise(resolve=>pending.push(()=>resolve({width,height,close(){closed++}})));
  }
  class Image{
    async decode(){
      assert.equal(this.src,'trees');
      this.width=this.height=2048;
    }
  }
  let decode=loader(fetch,bitmap,Image,location);
  const gl={
    canvas:{addEventListener:(k,fn)=>listeners.set(k,fn),removeEventListener:k=>listeners.delete(k)},
    TEXTURE_BINDING_2D:1,UNPACK_PREMULTIPLY_ALPHA_WEBGL:2,UNPACK_FLIP_Y_WEBGL:3,
    UNPACK_SKIP_ROWS:4,UNPACK_SKIP_PIXELS:5,
    createTexture(){const t={};textures.add(t);return t},
    deleteTexture:t=>textures.delete(t),isContextLost:()=>false,
    getParameter:k=>params.get(k),bindTexture:(_,t)=>params.set(1,t),
    pixelStorei:(k,v)=>params.set(k,v),texParameteri(){},
    texStorage2D(_,levels,format,w,h){
      const texture=params.get(1);
      assert(!texture.allocated,'never replace storage after a sampler has seen it');
      texture.allocated=true;
      allocated++;
      assert.deepEqual([levels,w,h],[8,2048,2048]);
    },
    activeTexture(){},uniform1i(){assert(params.get(1).allocated)},
    texSubImage2D(_,level,x,y,w,h){
      assert(textures.has(params.get(1)));
      assert.deepEqual([...params.values()].slice(1),[true,false,y,0]);
      assert.deepEqual([level,x,w],[0,0,2048]);
      uploads.push([y,h]);
    },
    generateMipmap(){filtered++;assert.equal(uploads.at(-1)[0]+uploads.at(-1)[1],2048)}
  };
  const warnings=[];
  let now=1000;
  const {prepare,release,bind,groves,foliageStats}=Function('loadImage','requestAnimationFrame','cancelAnimationFrame','surfaceFiles','location','console','performance','ease01',[
    read('forest'),read('meadow'),'let dirty=false;return {prepare:prepareFoliage,release:releaseFoliage,bind:bindFoliage,groves:groveTiles,foliageStats}'
  ].join('\n'))((...args)=>decode(...args),fn=>{frames.set(++serial,fn);return serial},
    id=>frames.delete(id),{woodland:'trees'},location,{warn:(_,error)=>warnings.push(error.message)},
    {now:()=>now},Function(read('flight')+';return ease01')());
  function stats(active=true,loading=false){
    const state={loading};
    foliageStats(gl,state,active);
    return state;
  }
  assert(!stats().loading);
  const first=prepare(gl);
  assert.equal(first,prepare(gl));await tick();assert.equal(pending.length,1);
  assert(stats().loading&&!stats(false).loading,'only visible woodland holds a snapshot');
  listeners.get('webglcontextlost')();
  assert(!stats().loading&&signals[0].aborted);
  const next=prepare(gl);
  pending.shift()();await tick();
  assert(!first.ready&&!next.ready&&stats().loading);
  assert.equal(closed,1);assert.equal(uploads.length,0);
  assert.equal(bind(gl,'foliage',12),0,'late atlas stays hidden during a draw');
  assert.equal(next.texture,params.get(1));
  assert.equal(stats().woodlandBytes,22369280);
  params.set(1,'road');params.set(2,false);params.set(3,true);params.set(4,17);params.set(5,3);
  pending.shift()();await tick();
  for(let i=1;i<8;i++){
    assert.deepEqual([...params.values()],['road',false,true,17,3]);
    assert(!next.ready&&stats().loading&&stats().woodlandBytes===22369280);
    assert.equal(filtered,0);assert.equal(frames.size,1);
    const [id,frame]=frames.entries().next().value;
    frames.delete(id);frame();await tick();
  }
  assert.deepEqual(uploads,Array.from({length:8},(_,i)=>[256*i,256]));
  assert.deepEqual([filtered,closed,allocated,frames.size],[1,2,2,0]);
  assert.deepEqual([...params.values()],['road',false,true,17,3]);
  assert(next.ready&&next.bytes===22369280);
  assert.equal(bind(gl,'foliage',12),0);
  now+=165;
  assert.equal(bind(gl,'foliage',12),.5);
  assert.equal(frames.size,1,'city and countryside share the wake-up');
  assert(stats().loading&&!stats(false).loading,'wait for visible crowns in a still');
  now+=165;
  assert.equal(bind(gl,'foliage',12),1);
  assert.equal(next.texture,params.get(1));
  assert.deepEqual(stats(),{loading:false,woodlandBytes:next.bytes});
  assert(stats(true,true).loading,'preserve pending terrain loads');
  release(gl);assert.equal(listeners.size+textures.size+frames.size,0);
  const interrupted=prepare(gl);await tick();pending.shift()();await tick();
  assert.equal(frames.size,1);
  listeners.get('webglcontextlost')();await tick();
  assert.deepEqual([frames.size,closed,filtered,uploads.length,interrupted.ready],[0,3,1,9,false]);
  decode=loader(fetch,undefined,Image,location);
  const fallback=prepare(gl);await tick();
  assert(fallback.ready);assert.deepEqual(uploads.at(-1),[0,2048]);
  assert.equal(bind(gl,'foliage',12),1,'a completed prefetch needs no extra fade');
  release(gl);
  decode=async()=>{throw Error('offline')};
  const failed=prepare(gl);await tick();
  assert.deepEqual(warnings,['offline']);
  assert(failed.retry&&!stats().loading,'a retry timer is not an active decode');
  const reserved=allocated;
  failed.retry=now-1;
  decode=loader(fetch,bitmap,Image,location);
  assert.equal(prepare(gl),failed);
  await tick();pending.shift()();await tick();
  assert.equal(allocated,reserved,'retry shares the same immutable texture');
  release(gl);
  await tick();
  assert.equal(listeners.size+textures.size+frames.size,0);

  const tiles=new Float32Array(101*4);
  for(const mobile of [false,true])for(const h of [1.8,45,190])for(let a=0;a<6.28;a+=.29){
    const n=groves(tiles,Math.cos(a),Math.sin(a),.3,Math.sqrt(.91),h,mobile);
    assert(n>=36&&n<=tiles.length);
    assert.deepEqual([...tiles.slice(0,3)],[-7,-7,4]);
    const unique=new Set();
    for(let i=0;i<n;i+=4){
      const [x,y,cell]=tiles.subarray(i,i+3);
      assert.equal(4096%cell,0);
      if(i<36)assert(Math.max(Math.abs(x+7),Math.abs(y+7))<=14);
      unique.add(x+','+y);
    }
    assert.equal(unique.size,n/4);
  }
}
(async()=>{
  await meadowWarmup();
  testTrees();
  await woodland();
  await testCache(1120);await testCache(390,'generated/');
  console.log('OK — '+poses+' near poses, eye clearance, picking, serial decode, cancellation, release and sampler restoration');
})().catch(err=>{console.error(err);process.exitCode=1});
