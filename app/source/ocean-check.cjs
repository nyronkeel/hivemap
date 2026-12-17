'use strict';
// Run with node source/ocean-check.cjs. No DOM, textures or GPU required.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Carto=require('../projection.js'),Hive=require('../hive.js');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const app=read('app'),glass=read('shells'),sea=read('ocean');
function expression(source,pattern){
  const match=pattern.exec(source);
  assert(match,'Missing model expression '+pattern);
  return match[1];
}
function near(actual,expected,error=1e-7){
  assert(Math.abs(actual-expected)<=error,actual+' != '+expected);
}
// Evaluate the same controls and ramps as the page, without starting it.
const model=Function('Hive','Carto',[
  'const OUTER_RATIO=Carto.OUTER_RATIO;',
  read('scene'),read('flight'),glass,sea,
  'const defaults='+expression(app,/const defaults\s*=\s*(\{[\s\S]*?\n\});/),
  'const hive=(v,o)=>'+expression(app,/const hiveFade\s*=\s*([^;]+);/),
  'const sky=(cam,o)=>'+expression(app,/const detail\s*=\s*([^;]*cam\.zoom[^;]*);/),
  'return {defaults,hive,sky,oceanState,shellMesh,shellRoofZ,shellPose,domeZ,orbitHeight,projectXY,MODEL_RADIUS_KM}'
].join('\n'))(Hive,Carto);
const o=model.defaults;
const view={a:0,x:460,y:370,r:40,flight:{tx:0,ty:0,ex:0,ey:0,ratio:Carto.OUTER_RATIO},zoom:.09};
const pose=opts=>model.shellPose(view,opts,920,740);
near(model.oceanState(view,o).level,2.32);
near(model.domeZ(o,0)*model.MODEL_RADIUS_KM,16000);
near(model.orbitHeight(o,'sun',0)*model.MODEL_RADIUS_KM,6000);
near(model.orbitHeight(o,'moon',0)*model.MODEL_RADIUS_KM,5500);
for(const domeKm of [12000,16000,20000])for(const radius of [100,155]){
  const opts={...o,domeKm,radius};
  for(const key of ['sun','moon'])for(const km of [1000,5500,8500]){
    opts[key+'Km']=km;
    for(const t of [0,.2,.75,.95,.999,1,1.01]){
      const r=t*radius/100;
      const limit=domeKm*Math.sqrt(Math.max(0,1-t*t));
      near(model.domeZ(opts,r)*20000,limit,1e-5);
      near(model.orbitHeight(opts,key,r)*20000,Math.min(km,.92*limit),1e-5);
    }
  }
}
console.log('OK — dome height, two orbit heights and rim clearance');

// Mirror the scalar equations in the actual vertex and water shaders.
// Depth is quantised as on the 24-bit offscreen target.
const cap=Function('z','exp','let compression=1;'+
  expression(glass,/float compression\s*=\s*1\.;([\s\S]*?)vec2 px=frame/)+
  'return z');
assert.match(glass,/gl_Position=hiveClip\(px,q\.y\*eye\.y\+z\*eye\.x,eye\.zw,frame\.z\)/);
assert.match(sea,/hiveHit\(pixel,d,frame\.xyz,eye\.zw\)/);
const clipBias=Number(expression(Hive.lensGLSL,/\bw-([\d.]+),w\);/));
const recoverW=Function('depth','max','return '+expression(Hive.lensGLSL,/float w=([^;]*depth[^;]+);/));
const recoverAxis=Function('w','origin','lens','return '+expression(Hive.lensGLSL,/float axial=([^;]+);/));
const counts=[0,0,0,0],owners=new Uint8Array(Hive.cells.length);
assert.doesNotMatch(glass,/cellDayGLSL|cellDayBinding|\bin float owner\b/);
const samples=[];
let maximum=0;
for(const chart of [false,true]){
  const {batches,indices,data,elevation}=model.shellMesh(Hive.cells,chart);
  const profile=new Uint8Array(elevation.buffer,elevation.byteLength,data.length/6);
  const corners=new Uint8Array(elevation.buffer,elevation.byteLength+profile.length,profile.length);
  assert.equal(elevation.buffer.byteLength,14*profile.length);
  assert.equal(corners.length,profile.length);
  assert.equal(profile.length,data.length/6);
  const settings=[25,100,160].map(shellHeight=>({...o,shellHeight}));
  const lifts=settings.map(opts=>pose(opts).heights);
  assert(indices instanceof Uint16Array,'16-bit batch budget exceeded');
  for(const [j,b] of batches.entries()){
    counts[b.kind]++;
    if(b.kind===1)owners[b.cell.id]++;
    const begin=b.offset/indices.BYTES_PER_ELEMENT;
    const first=indices[begin];
    const end=j+1<batches.length?indices[begin+b.count]:data.length/6;
    if(b.kind===0){
      assert.equal(profile[first],0);
      assert.equal(profile[end-1],240);
      for(let i=0;i<b.cell.edge.length;i++)
        assert.equal(corners[end-b.cell.edge.length+i]===0,i%12===0,'false glass joint');
      assert(b.coarse.some(i=>profile[i]===120),'moving mesh lost the glass seam');
    }
    const valid=i=>i>=first&&i<end;
    assert(indices.subarray(begin,begin+b.count).every(valid)&&b.coarse.every(valid));
    assert(b.coarse.length>0&&b.coarse.length<b.count);
    if(chart){
      const r=b.kind===2?233/448:123/448;
      const x=data[6*end-6],y=data[6*end-5],d=Math.hypot(x,y);
      assert(Math.abs(b.radius-r)<.025);
      const getRadius=b.kind===2?Hive.secondRadius:Hive.firstRadius;
      near(d,getRadius(x/d,y/d));
      const n=b.kind===2?144:112;
      const radii=[];
      for(let j=end-n;j<end;j++){
        const x=data[6*j],y=data[6*j+1],rho=Math.hypot(x,y);
        near(rho,getRadius(x/rho,y/rho),2e-6);radii.push(rho);
      }
      assert(Math.max(...radii)-Math.min(...radii)>(b.kind===2?.035:.009));
      if(b.kind===3)near(data[6*first+2]*pose(o).heights[3],model.domeZ(o,0)*r);
    }
    for(let i=first;i<end;i++){
      const x=data[6*i],y=data[6*i+1];
      if(b.kind===1)assert.equal(Hive.nearest(x,y).id,b.cell.id,'ring crossed a cell boundary');
      let previous=-Infinity;
      for(const [k,gain] of lifts.entries()){
        const z=cap(data[6*i+2]*gain[b.kind]+elevation[3*i],Math.exp);
        if(!b.kind&&profile[i]<=120)near(model.shellRoofZ(b.cell,x,y,settings[k]),z,3e-6);
        assert(z>=previous&&z>=0&&z<2.30,'inflated shell crossed the water film');
        previous=z;
        maximum=Math.max(maximum,z);
      }
      if(i===first||i===end-1)samples.push([x,y,previous]);
    }
  }
}
assert.deepEqual(counts,[37,43,1,1]);
assert.deepEqual([...owners],Hive.cells.map(c=>c.belts));
assert(maximum>2.29,'the compression branch was not exercised');
console.log('OK — 82 shells, both LODs, peak at 160%:',maximum.toFixed(6));

let rays=0;
for(const device of [.65,1,1.5])for(const a of [0,.43,2.6,4.7])for(const tilt of [4,23,54,90]){
  const s=Math.sin(tilt*Math.PI/180),c=Math.cos(tilt*Math.PI/180);
  const cos=Math.cos(a),sin=Math.sin(a),ratio=Carto.OUTER_RATIO;
  const f={x0:460,y0:347,R:view.r*ratio,tx:-.53,ty:.73,z:.06,D:1110/(view.r*ratio),ratio};
  const v={...view,a,s,c,r:view.r*device,flight:f,
    x:(f.x0-f.R*(cos*f.tx-sin*f.ty))*device,
    y:(f.y0-f.R*s*(sin*f.tx+cos*f.ty))*device};
  const [ox,oy,invF,target]=Hive.lens(v);
  near(ox,f.x0*device);near(oy,f.y0*device);near(invF,1/(1110*device));
  const visible=Hive.frustum(v,920*device,740*device,[ox,oy,invF,target]);
  for(const [x,y,z] of samples){
    const right=cos*x-sin*y,along=sin*x+cos*y;
    const w=1-(along*c+z*s-target)*v.r*invF;
    const px=ox+(v.x+right*v.r-ox)/w,py=oy+(v.y+(along*s-z*c)*v.r-oy)/w;
    if(px>=0&&px<=920*device&&py>=0&&py<=740*device)
      assert(visible(right,along,0,0,z,z),'view frustum culled a visible shell');
    const depth=1-clipBias/(2*w),d=Math.round(depth*0xffffff)/0xffffff;
    const rw=recoverW(d,Math.max),axis=recoverAxis(rw,{z:v.r},{z:invF,w:target});
    const qx=(ox-v.x+(px-ox)*rw)/v.r,qy=(oy-v.y+(py-oy)*rw)/v.r;
    // Error bound for one half-bin of the non-linear depth buffer.
    const tolerance=1.5*w*w/(clipBias*0xffffff*v.r*invF);
    near(axis*s-qy*c,z,tolerance);
    near(qy*s+axis*c,along,tolerance);
    near(qx,right,tolerance);
    rays++;
  }
}
console.log('OK —',rays,'perspective glass and water depth round trips');

// Check the local sea mip footprint against projected neighbouring rays,
// including the corners of a wide frame and both sides of the screen.
const ground=read('ground'),shore=read('shore');
const footprint=Function('eye','focal','offset','metres','rd',`
  const max=Math.max,vec2=Math.hypot,length=x=>x;
  const drop=${expression(ground,/float drop=([^;]+);/)};
  const span=${expression(ground,/float span=([^;]+);/)};
  return ${expression(ground,/float waterPixel=([^;]+);/)};
`);
for(const tilt of [4,11,37,90])for(const focal of [320,910]){
  const angle=tilt*Math.PI/180,eye={x:Math.sin(angle),y:Math.cos(angle)};
  const hit=(x,y)=>{
    const t=992/(eye.x*focal+eye.y*y);
    return [t*x,t*(eye.x*y-eye.y*focal)];
  };
  for(const x of [-1.4,0,1.4])for(const y of [-.04,0,.49]){
    const offset={x:x*focal,y:y*focal},delta=.001;
    const metres=Math.hypot(...hit(offset.x,offset.y),992);
    function speed(dx,dy){
      const a=hit(offset.x-dx,offset.y-dy),b=hit(offset.x+dx,offset.y+dy);
      return Math.hypot(a[0]-b[0],a[1]-b[1])/(2*delta);
    }
    const expected=Math.max(speed(delta,0),speed(0,delta));
    near(footprint(eye,focal,offset,metres,{z:-992/metres})/expected,1,1e-6);
  }
}
// Whole-period shifts of the camera origin must not change either train.
const bend=Number(expression(shore,/vec2 warp=([.\d]+)\*sin/))*2*Math.PI;
for(const key of ['a','b']){
  const axes=expression(shore,new RegExp('vec2 '+key+'=mat2\\(([^)]+)')).split(',').map(Number);
  assert(axes.every(Number.isInteger));
  const [a,b,c,d]=axes;
  near(a*c+b*d,0);
  near(Math.hypot(a,b),Math.hypot(c,d));
  const span=Number(expression(shore,new RegExp('swatch\\('+key+',5.,([.0-9]+)/pixel')));
  assert((Math.hypot(a,b)+bend)*span<=4096,'wave filter undersamples warped fronts');
}
console.log('OK — projected wave footprints and periodic wind scales');

function layers(zoom){
  const v={...view,zoom},hiveFade=model.hive(v,o);
  const opts={...o,hive:hiveFade>0,hiveFade};
  const {film,volume}=model.oceanState(v,opts);
  const caps=model.shellPose(v,opts,920,740)?.weights??[0,0,0,0];
  near(caps[3]+model.sky(v,o),1);
  return [film,volume,...caps];
}
const path=Array.from({length:2401},(_,i)=>layers(.075+i*.001));
assert(path[0].every(x=>x===1)&&path.at(-1).every(x=>x===0));
for(let i=path.length-1;i>0;i--){
  assert.deepEqual(layers(.075+i*.001),path[i]);
  for(let j=0;j<6;j++){
    const delta=path[i-1][j]-path[i][j];
    assert(delta>=0&&delta<.017,'discontinuous layer '+j);
  }
}
near(layers(.53)[5],.5);
near(layers(1.65)[4],.5);
assert.deepEqual(pose({...o,nested:false}).weights,[1,0,0,0]);
assert.equal(model.oceanState(view,{...o,ocean:false}).volume,0);
console.log('OK — water, shells and inner sky fade in both directions');

for(const [lat,lon] of [[61,87],[73,-42],[0,24],[-12,-52],[-27,134],[-45,-69]]){
  const {area,east,north}=Carto.localScale(lat,lon);
  near(area,1,1e-5);
  assert(east>.90&&east<1.10&&north>.90&&north<1.10);
}
const aus=Carto.localScale(-27,134);
assert(aus.east*aus.north-aus.area>.03,'skew must enter the area determinant');
assert.equal(Carto.gaps.length,14);
for(const [,lo,hi] of Carto.gaps){
  const lon=(lo+hi)/2,scale=Carto.localScale(-23,lon);
  assert(scale.area>1&&scale.east>1&&Number.isFinite(scale.area));
  near(Carto.localScale(40,lon).area,1,1e-5);
}
console.log('OK — six land samples and 14 ocean gaps');
