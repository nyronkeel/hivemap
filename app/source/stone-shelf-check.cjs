'use strict';
// Verify the actual triangles, including the final sector across the seam.
// Averaging normals can conceal folded faces and steep radial creases.
const assert=require('node:assert/strict');
const fs=require('node:fs'), Hive=require('../hive.js');
const src=fs.readFileSync(__dirname+'/../cavern.js','utf8');
const cavernMesh=Function('Hive',src+';return cavernMesh')(Hive);
const {vertices:p,indices,full}=cavernMesh();
const stride=448*8;
// Every CPU contour must meet the same profile as the physical wall,
// including the closing edge. Near-eye clipping is per face.
const rows=cavernMesh(true);
const valleys=cavernMesh('valleys');
const nearestLakes=valleys.filter(lake=>Math.hypot(lake.x,lake.y)<24);
assert.equal(nearestLakes.length,6);
const oceanState=Function(['flight','ocean'].map(name=>
  fs.readFileSync(__dirname+'/../'+name+'.js','utf8')).join('\n')+';return oceanState')();
function depth(waterLevel,ocean=true,zoom=.067){
  return oceanState({zoom},{ocean,waterLevel}).lakeDepth;
}
assert.equal(depth(50,false),0);
assert.equal(depth(70,true,.42),0);
const depths=[depth(50),depth(60),depth(70)];
for(const lake of valleys){
  assert.equal(lake.level,0);
  for(const percentage of [50,60,70]){
    const tide=oceanState({zoom:.067},{ocean:true,waterLevel:percentage});
    assert.equal(lake.level+tide.lakeDepth,tide.level);
  }
}
assert(depths[0]>0&&depths[1]>depths[0]&&depths[2]>depths[1]);
for(const lake of valleys)assert(lake.level+depths[2]<4.1,'water overtops the rock bridge');
assert.equal(rows.length,17);
for(const [j,row] of rows.entries()){
  assert.equal(row.length,224*3);
  for(let i=0;i<row.length;i++){
    assert.equal(row[i],p[4*j*stride+Math.floor(i/3)*16+i%3]);
  }
}
const fallback=fs.readFileSync(__dirname+'/../fallback.js','utf8');
class Contour extends Array {
  lineTo(x,y){this.push([x,y])}
  closePath(){this.closed=true}
}
const [strip,projector,plane,contour]=Function('Path2D',
  fallback+';return [rockStrip,rockProjector,rockPlane,lakeContour]')(Contour);
// Project every Canvas contact back into the real ice chart. In particular
// a reflection before rotation would line up only a few of the neighbours.
let contacts=0;
for(const lake of valleys){
  const {bank,angle,mirror,scale,level}=lake;
  const foot=contour(bank,0),lip=contour(bank,1);
  const lines=depths.map(d=>contour(bank,d/(4.24-level)));
  assert([foot,lip,...lines].every(path=>path.closed&&path.length===bank.length/4));
  const c=Math.cos(angle),s=Math.sin(angle);
  let low=Infinity,high=0;
  for(const [i,[x,y]] of foot.entries()){
    const u=scale*mirror*(c*x-s*y),v=scale*(s*x+c*y);
    const ray=Math.round(Math.atan2(v,u)*448/(2*Math.PI)+448)%448;
    assert.equal(ray,i*448/foot.length);
    const contact=Hive.perimeter[ray]-Math.hypot(u,v);
    assert(contact>.04&&contact<.14,'neighbouring ice does not meet the rock');
    const r=Math.hypot(x,y),outer=Math.hypot(...lip[i]);
    low=Math.min(low,outer);high=Math.max(high,outer);
    assert(outer>r&&outer<10.5,'missing or overlapping rock shoulder');
    for(const [j,line] of lines.entries()){
      const [a,b]=line[i],t=(Math.hypot(a,b)-r)/(outer-r);
      assert(Math.abs(a*y-b*x)<1e-5&&t>0&&t<1);
      assert(Math.abs(t*t*(3-2*t)*(4.24-level)-depths[j])<1e-5,'water crosses the bank');
    }
    contacts++;
  }
  assert(high-low>1.3,'neighbouring rock has lost its buttresses');
}
console.log(valleys.length,'neighbours,',contacts,'ice contacts and',depths.length,'water levels');
for(const depth of [-.25,.04,1]){
  let faces=0,area=0,last,first;
  const path={
    moveTo(x,y){first=last=[x,y];area=0},
    lineTo(x,y){
      assert(Number.isFinite(x+y));
      area+=last[0]*y-last[1]*x;last=[x,y];
    },
    closePath(){
      this.lineTo(...first);
      assert(area>0,'overlapping rock faces must not cancel');
      faces++;
    }
  };
  // The farther half always lies in front of the camera. The two sides
  // straddle its near plane when the near half passes behind the eye.
  const ring=r=>[-r,-r,1,0,r,-r,1,0,r,r,depth,0,-r,r,depth,0];
  strip(path,ring(1),ring(2));
  assert.equal(faces,depth<.04?3:4);
}
// Compare the projected paths before and after culling. Keep any face
// whose bounding box can reach even the filter margin, vertex for vertex.
function paths(lower,upper,view,canvas,size){
  const keep=[],pad=2+2*72*view.r/size;
  const path={
    moveTo(x,y){this.xy=[x,y];this.l=this.r=x;this.t=this.b=y},
    lineTo(x,y){
      this.xy.push(x,y);
      this.l=Math.min(this.l,x);this.r=Math.max(this.r,x);
      this.t=Math.min(this.t,y);this.b=Math.max(this.b,y);
    },
    closePath(){
      const {x,y,r}=view;
      if(x+this.r*r>=-pad&&x+this.l*r<=canvas.width+pad&&
        y+this.b*r>=-pad&&y+this.t*r<=canvas.height+pad)keep.push(this.xy);
    }
  };
  return {count:strip(path,lower,upper),keep};
}
let before=0,after=0,kept=0;
for(const [width,height] of [[1280,720],[375,812]]){
  const canvas={width,height},ratio=123/448;
  for(const [pitch,D,tx,ty,yaw,size] of [
    [90,8,0,0,0,512],[23,14,0,0,0,1280],[44,6,2,-1,.7,512],
    [33,9,5,4,1.3,1280],[23,5,-4,-1,-1.7,512]
  ]){
    const r=Math.max(height*1.48,width*.78)/D;
    const s=Math.sin(pitch*Math.PI/180),c=Math.cos(pitch*Math.PI/180);
    const dx=Math.sin(yaw)*ty-Math.cos(yaw)*tx,dy=-s*(Math.sin(yaw)*tx+Math.cos(yaw)*ty);
    const view={a:yaw,r,s,c,x:width/2+r*dx,y:height/2+r*dy,
      flight:{x0:width/2,y0:height/2,D:D/ratio,ratio,tx:tx/ratio,ty:ty/ratio,z:0,R:r*ratio}};
    const [ox,oy,k,target]=Hive.lens(view);
    const project=projector(view,canvas,size,(view.x-ox)/r,(view.y-oy)/r,k*r,target);
    // Clipping the recessed lake to its projected mouth must not move its
    // centre relative to the same physical point on the GPU mesh.
    view.flight.ex=(tx+D*c*Math.sin(yaw))/ratio;
    view.flight.ey=(ty+D*c*Math.cos(yaw))/ratio;
    const shelf=plane(view,4.24);
    if(shelf)for(const {x,y,level:bed} of nearestLakes)for(const height of [0,...depths]){
      const level=bed+height;
      const water=plane(view,level,4.24);
      const u=shelf.x+shelf.scale*(water.x+water.scale*x);
      const v=shelf.y+shelf.scale*(water.y+water.scale*y);
      const out=new Float64Array(8);
      project([x,y,level,u,v,0],out);
      for(const i of [0,1])assert(Math.abs(out[i]*out[6]-out[i+4]*out[2])<1e-8);
    }
    let prev,unculled,n=0;
    for(const row of rows){
      const current=new Float64Array(row.length/3*4);
      project(row,current);
      const full=current.slice();
      for(let j=3;j<full.length;j+=4)full[j]=0;
      if(prev){
        const all=paths(unculled,full,view,canvas,size);
        const visible=paths(prev,current,view,canvas,size);
        assert.deepEqual(visible.keep,all.keep);
        before+=all.count;after+=visible.count;kept+=visible.keep.length;n+=visible.count;
      }
      prev=current;unculled=full;
    }
    if(pitch===90)assert.equal(n,0,'invisible wall still submitted');
  }
}
assert(kept>0&&after<before);
console.log('Canvas rock faces',before,'before,',after,'after,',kept,'in-frame and filter bounds unchanged');
assert.doesNotMatch(src,/\bdiscard\b|\brockPass\b/);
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
// Intersect a vertical ray with the actual pair of triangles in a sector.
// Check the seam as well as the vertices: an oblique triangle can cut off
// an ice tip even when its three corners are at the correct height.
function shelfHeight(x,y,step){
  const i=Math.floor((Math.atan2(y,x)/(2*Math.PI)+1)*448/step)*step%448;
  function face(a,b,c){
    const u=p[b]-p[a],v=p[b+1]-p[a+1],m=p[c]-p[a],n=p[c+1]-p[a+1];
    const X=x-p[a],Y=y-p[a+1],d=u*n-v*m,s=(X*n-Y*m)/d,t=(u*Y-v*X)/d;
    if(s>=-1e-6&&t>=-1e-6&&s+t<1.000001)
      return p[a+2]+(p[b+2]-p[a+2])*s+(p[c+2]-p[a+2])*t;
  }
  for(let j=60;j<112;j+=step){
    const a=j*stride+i*8,b=j*stride+(i+step)%448*8,c=a+step*stride,d=b+step*stride;
    const z=face(a,c,b)??face(b,c,d);
    if(z!==undefined)return z;
  }
  assert.fail('opening outside the shelf');
}
for(const lake of nearestLakes)for(const [i,r] of Hive.perimeter.entries()){
  const a=i*Math.PI/224,c=Math.cos(lake.angle),s=Math.sin(lake.angle);
  const x=lake.mirror*Math.cos(a)/lake.scale,y=Math.sin(a)/lake.scale;
  const height=(radius,step)=>shelfHeight(lake.x+radius*(x*c+y*s),lake.y+radius*(y*c-x*s),step)-lake.level;
  assert(height(r,1)<depths[0],'ice tip above normal water');
  assert(height(r,2)<depths[2],'high tide misses ice on alternate bearings');
  // A normal tide must stay within one bank width of the ice. At high
  // tide the wider bays can flood, but the ridge between hives stays dry.
  assert(height(r+1.3,1)>depths[0],'normal waterline detached from ice');
  for(const step of [1,2])
    assert(height(11.5*lake.scale,step)>depths[2],'submerged rock bridge');
}
const carved=new Uint8Array(p.length/8);
for(let k=stride;k<p.length;k+=8){
  const prev=k-stride;
  assert(Math.hypot(p[k],p[k+1])>Math.hypot(p[prev],p[prev+1]),'fold in the cave profile');
  if(k<55*stride)assert(p[k+2]>p[prev+2],'ledge dipping into the basin');
  if(k>=60*stride){
    const lake=valleys.find(({x,y})=>(p[k]-x)**2+(p[k+1]-y)**2<10.5**2);
    if(!lake)assert(Math.abs(p[k+2]-4.24)<.11,'shelf detached from the neighbouring lips');
    else{
      carved[k/8]=1;
      assert(p[k+2]>=lake.level-1e-6&&p[k+2]<4.35,'unsealed lake bed');
    }
  }
}
assert.equal(indices.length,full);
{
  const start=0,end=indices.length;
  let maxSlope=0;
  const floors=new Uint32Array(nearestLakes.length);
  for(let t=start;t<end;t+=3){
    const a=indices[t]*8,b=indices[t+1]*8,c=indices[t+2]*8;
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2];
    const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
    const area=x*v-u*y;
    assert(area>0,'overturned triangle in the cave');
    if(Math.min(a,b,c)<56*stride)continue;
    if(carved[a/8]||carved[b/8]||carved[c/8]){
      for(const [i,lake] of nearestLakes.entries()){
        if(Math.hypot(p[a]-lake.x,p[a+1]-lake.y)<9&&
           Math.abs(p[a+2]-lake.level)<1e-6&&z===0&&w===0)floors[i]++;
      }
      continue;
    }
    maxSlope=Math.max(maxSlope,Math.hypot(y*w-z*v,z*u-x*w)/area);
  }
  assert(floors.every(count=>count>100),'neighbouring lake missing its physical floor');
  assert(maxSlope<.10,'abrupt change of slope on the shelf');
  console.log((end-start)/3,'triangles, maximum shelf angle',
      (Math.atan(maxSlope)*180/Math.PI).toFixed(2),'degrees');
}
