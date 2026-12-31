'use strict';
// All positions refer to the unrotated central disk, +Y towards Greenwich, +Z up.
const wrapX=x=>x-2*Math.floor((x+1)*.5);
const ease01=x=>{x=Math.max(0,Math.min(x,1));return x*x*(3-2*x)};
let dem,selectedCode=null, heightAt=()=>0;
// Seamless ridged noise for the small relief below the resolution of the
// terrain height grid. The CPU and GPU interpolate the same byte field.
let ridgeData;
function makeRidges(){
  if(ridgeData)return ridgeData;
  const rand=randomSeries(785543),values=Float32Array.from({length:65536},()=>rand()*2-1);
  function sample(x,y,n){
    x*=n;y*=n;
    const ix=Math.floor(x),iy=Math.floor(y);
    const a=ix&(n-1),b=(ix+1)&(n-1),c=(iy&(n-1))*256,d=((iy+1)&(n-1))*256;
    const u=ease01(x-ix),v=ease01(y-iy);
    return ((1-u)*values[c+a]+u*values[c+b])*(1-v)+((1-u)*values[d+a]+u*values[d+b])*v;
  }
  ridgeData=new Uint8Array(512*512);
  for(let j=0;j<512;j++)for(let i=0;i<512;i++){
    const x=i/512,y=j/512;
    const u=x+.023*sample(y,x,8)+.004*sample(x,y,32);
    const v=y+.034*sample(x,y,8)+.005*sample(y,x,32);
    let h=0,amp=.5;
    for(let n=16;n<=256;n*=2){
      const r=1-Math.abs(sample(u,v,n));
      h+=amp*r*r;
      amp*=.55;
    }
    ridgeData[512*j+i]=255*clamp((h-.21)*1.36,0,1);
  }
  return ridgeData;
}
function ridgesAt(x,y){
  const u=x*32*512-.5,v=y*32*512-.5,i=Math.floor(u),j=Math.floor(v);
  const a=i&511,b=(i+1)&511,c=(j&511)*512,d=((j+1)&511)*512;
  const p=u-i,q=v-j,t=makeRidges();
  return ((1-q)*(t[a+c]*(1-p)+t[b+c]*p)+q*(t[a+d]*(1-p)+t[b+d]*p))/255;
}
// Keep at most 1 MiB of temporary RGBA pixels per strip, including
// the optional relief. Lower readback overhead and yield to input.
async function heightStrips(img,consume){
  const w=img.width,h=img.height,rows=Math.max(1,Math.floor(262144/w));
  const stripe=layer(w,rows,true);
  let slice=performance.now();
  try{
    for(let y=0;y<h;y+=rows){
      const n=Math.min(rows,h-y);
      stripe.clearRect(0,0,w,n);
      stripe.drawImage(img,0,y,w,n,0,0,w,n);
      consume(stripe.getImageData(0,0,w,n).data,y,n);
      if(y+n<h&&performance.now()-slice>6){
        await yieldToInput();slice=performance.now();
      }
    }
  }finally{stripe.canvas.width=1}
}
async function heightChannel(img){
  const w=img.width,data=new Uint8Array(w*img.height);
  await heightStrips(img,(rgba,y,n)=>{
    for(let i=0;i<w*n;i++)data[y*w+i]=rgba[i*4];
  });
  return data;
}
// hills() uses the outer chart instead of the relief texture beyond
// the second ring. Keep just its red, blue and alpha channels. Trim
// transparent ends and leave a two-texel guard around the unused centre.
async function outerHeights(img){
  const size=img.width,mid=size>>1,hole=Math.max(0,size*.25*Math.sqrt(.653)-2);
  const rows=new Array(size*2),offsets=new Int32Array(size*2);
  await heightStrips(img,(rgba,y,n)=>{
    for(let j=0;j<n;j++){
      const dy=y+j+.5-size*.5,skip=Math.floor(Math.sqrt(Math.max(0,hole*hole-dy*dy)));
      const start=j*size*4;
      for(let side=0;side<2;side++){
        let a=side?mid+skip:0,b=side?size:mid-skip;
        while(a<b&&!rgba[start+a*4+3])a++;
        while(b>a&&!rgba[start+b*4-1])b--;
        if(a===b)continue;
        const index=2*(y+j)+side,row=new Uint8Array(3*(b-a));
        rows[index]=row;offsets[index]=a;
        for(let i=start+a*4,k=0;k<row.length;i+=4){
          row[k++]=rgba[i];row[k++]=rgba[i+2];row[k++]=rgba[i+3];
        }
      }
    }
  });
  return {size,mid,rows,offsets};
}
function outerWeight({size,mid,rows,offsets},x,y){
  const u=(.5+.25*x)*size-.5,v=(.5+.25*y)*size-.5;
  const i=Math.floor(u),j=Math.floor(v),t=u-i,s=v-j;
  let land=0,alpha=0;
  // Filter the source channels before the nonlinear shoreline threshold.
  for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
    const col=i+dx,index=2*(j+dy)+(col>=mid?1:0);
    const row=rows[index],k=3*(col-offsets[index]);
    if(!row||k<0||k>=row.length)continue;
    const w=(dx?t:1-t)*(dy?s:1-s);
    land+=w*(row[k]-.37*row[k+1]);alpha+=w*row[k+2];
  }
  return ease01((land/255-.04)/.27)*alpha/255;
}
function heightRadius(x,y,d){
  if(d<=.835||d*OUTER_RATIO>=1)return d;
  return Hive.chartRadius(x,y,d*OUTER_RATIO,true)/OUTER_RATIO;
}
async function readElevation(img,relief,overview){
  const n=relief.width,rim=await heightChannel(relief);
  const outer=overview?await outerHeights(overview):null;
  function iceHeight(x,y,d){
    if(!o.outer||d<=1)return 0;
    const r=d*OUTER_RATIO;
    if(r>=1.82)return 0;
    if(outer&&r*r>.653){
      const land=outerWeight(outer,x*OUTER_RATIO,y*OUTER_RATIO);
      return land?land*(.10+.28*ridgesAt(x,y)):0;
    }
    if(r>=1)return 0;
    const data=rim,ratio=OUTER_RATIO;
    const u=clamp(n*(.5+.5*x*ratio)-.5,0,n-1.001);
    const v=clamp(n*(.5+.5*y*ratio)-.5,0,n-1.001);
    const k=(u|0)+(v|0)*n,t=u-(u|0),s=v-(v|0);
    const h=(1-s)*((1-t)*data[k]+t*data[k+1])+s*((1-t)*data[k+n]+t*data[k+n+1]);
    const height=h/255*(.55+.45*ridgesAt(x,y))*ease01(Math.abs(1-r)*40);
    if(r<.455||r>.57)return height;
    const [sx,sy,z]=secondShelf(x*ratio,y*ratio,r);
    const cover=shelfWeight(z);
    return height+cover*(glacierHeight(sx,sy)-height);
  }
  const w=img.width,h=img.height,a=await heightChannel(img);
  return (x,y,lat,lon,source)=>{
    const radius=Math.hypot(x,y),d=heightRadius(x,y,radius);
    // Match chartPoint in the surface shader. Keep the surveyed latitudes
    // untouched and resolve both height fields in the same source frame.
    if(d!==radius){
      x*=d/radius;y*=d/radius;
      // The district and skyline can supply coordinates from before the
      // chart warp. Sample the same physical point as the camera instead.
      lat=lon=undefined;
    }
    if(d>=.87){
      if(d>=shelfEnd)return iceHeight(x,y,d);
      const h=glacierHeight(x,y);
      return d<=shelfOuter?h:h+(iceHeight(x,y,d)-h)*(1-shelfWeight(d));
    }
    lat??=Carto.latitude(d);lon??=Carto.inverse(lat,Math.atan2(x,y)/RAD);
    const u=(lon/360+1.5)*w-.5,v=clamp((.5-lat/180)*h-.5,0,h-1.001);
    const i=Math.floor(u)%w,j=(v|0)*w,t=u-Math.floor(u),s=v-(v|0),k=(i+1)%w;
    const coarse=((1-s)*(a[i+j]*(1-t)+a[k+j]*t)+s*(a[i+j+w]*(1-t)+a[k+j+w]*t))/255;
    let elevation=dem?.sample(lon,lat,coarse,source)??coarse;
    if(d<.062){
      const island=polarRelief.sample(x,y);
      if(island>0)elevation=Math.max(elevation,island*(.84+.23*ridgesAt(x,y)));
    }
    return elevation*(1-ease01((d-.827)/.023));
  };
}
const descentZoom=16384,streetZoom=33554432,streetHeight=1.8;
function viewFrame(camera,base,ratio,x0,y0,s,c){
  const a=camera.yaw*RAD,sa=Math.sin(a),ca=Math.cos(a);
  const tx=camera.tx,ty=camera.ty;
  let R=base*camera.zoom*ratio;
  // The final octave ends at eye level at any tilt, including on mobile.
  // Keep the projection and picking radius in sync as the field of view narrows.
  const metres=MODEL_RADIUS_KM*1000;
  const descent=gpu&&tiled()?clamp(Math.log2(camera.zoom/descentZoom)/11,0,1):0;
  if(descent>0){
    const end=innerHeight*.95*s*metres/streetHeight;
    R*=Math.pow(end/(streetZoom*base*ratio),descent);
  }
  const r=R/ratio;
  const scale=R/Math.min(innerWidth,innerHeight);
  const blend=gpu&&tiled()?ease01((Math.log2(scale)+.28)/2.75):0;
  // Perspective never switches off. Blend only controls ground detail
  // and a continuous change of focal length on approach to street level.
  const survey=Math.max(innerHeight*1.48,innerWidth*.78);
  let D=(survey+blend*(innerHeight*.95-survey))/R;
  if(o.outer&&o.hive&&D*ratio>1){
    // Dolly across the shelf before diving. In cell radii the same preset
    // must reach the opening even on a tall, narrow screen.
    const distance=D*ratio;
    const reach=2+3.45*(.224/camera.zoom)**.4;
    const approach=ease01((camera.zoom-.067)/.157);
    const rounding=Math.max(0,.65-Math.abs(reach-distance));
    const limit=Math.min(distance,reach)-rounding*rounding/2.6;
    const span=distance*Math.pow(limit/distance,approach);
    const run=span*c,height=span*s;
    const radius=Math.hypot(tx*ratio+sa*run,ty*ratio+ca*run);
    // The highest shelf is below 4.35. Round the approach to it and
    // release the lift inside the innermost foot, in either direction.
    const shoulder=ease01((radius-3.85)/2.75);
    const floor=4.8*shoulder;
    const band=1.6*shoulder;
    const overlap=Math.max(0,band-Math.abs(height-floor));
    const rise=Math.max(height,floor)+(band?overlap*overlap/(4*band):0);
    const length=Math.hypot(run,rise);
    s=rise/length;c=run/length;D=length/ratio;
  }
  // The target follows the DEM. Lift the eye on steep slopes before intersecting terrain.
  // Finish the handoff before the first district appears at 22 km.
  // Its fallback, the skyline and the approach then read 25 m per DEM
  // level, including at the vertical lens. Keep the outer shelves and
  // distant overview on their own exaggerated scale.
  const strength=o.terrain*.01;
  const overview=.00104*strength*ease01((scale-4)/13)*ease01(c*8);
  const metric=255*25/metres*clamp(strength,0,1);
  // The actual coastline stretches with the rim. Only switch back to
  // the ice scale in the flat strip between the last DEM and the shelf.
  const localWeight=D*metres<64000?ease01((64000-D*metres)/42000)*
    (1-ease01((heightRadius(tx,ty,Math.hypot(tx,ty))-.85)/.02)):0;
  const gain=blend*(overview+localWeight*(metric-overview));
  const tz=gain?heightAt(tx,ty)*gain:0;
  const ex=tx+sa*D*c,ey=ty+ca*D*c;
  const floor=gain?heightAt(ex,ey)*gain:0;
  const lift=ease01((Math.log2(scale)-8)/4);
  const clearance=.000048+lift*(Math.min(.000048,Math.max(streetHeight/metres,.65*D*s))-.000048);
  const local=ease01((Math.log2(scale)-13)/5);
  const z=Math.max(tz+local*(floor-tz),floor+clearance-D*s);
  const flight={tx,ty,z,D,gain,blend,x0,y0,R,ratio,scale,alt:z+D*s-floor,ex,ey,floor};
  return {r,x:x0-R*(ca*tx-sa*ty),y:y0-R*s*(sa*tx+ca*ty),s,c,a,flight};
}
function hiveVisibility(v){
  const f=v.flight;
  // A lateral move may still be above the shelf at the usual handover.
  const inside=ease01((6.6-Math.hypot(f.ex,f.ey)*f.ratio)/1.4);
  return 1-inside*ease01((v.zoom-.35)/.49);
}
function screenToDisk(v,x,y,pick=false,plane){
  const {tx,ty,x0,y0,D,gain,z}=v.flight;
  const a=Math.sin(v.a),b=Math.cos(v.a),f=1/D;
  const dx=(x-x0)/v.r,dy=(y-y0)/v.r,den=v.s+dy*v.c*f;
  if(den<=.001)return;
  let h=pick&&gain?heightAt(tx,ty)*gain:(plane??z),u,w;
  for(let i=0;i<(pick&&gain?6:1);i++){
    w=(dy+(h-z)*(v.c-v.s*dy*f))/den;
    const right=dx*(1-f*(w*v.c+(h-z)*v.s));
    u=tx+b*right+a*w;
    const north=ty-a*right+b*w;
    if(!pick||!gain||i===5)return [u,north];
    h=heightAt(u,north)*gain;
  }
}
function centralView(cam){
  const v=getView(cam);
  return {...v,adjusted:tiled(),r:v.r*(o.outer?OUTER_RATIO:1)};
}
// Steer a zoom into the central cell. Manual panning stays available
// throughout the entrance, across the overview and at street level.
const hiveOrbit=z=>ease01((.69-z)/.43);
const nearestYaw=(angle,from)=>from+wrapX((angle-from)/180)*180;
function constrain(){
  // All 37 cell centres lie within 7.5 radii of the home cell.
  const radius=o.outer&&o.hive?(1.04+(7.5-1.04)*hiveOrbit(goal.zoom))/OUTER_RATIO:
    o.outer?1.061/OUTER_RATIO:1.04;
  const k=Math.min(1,radius/Math.max(.00001,Math.hypot(goal.tx,goal.ty)));
  goal.tx*=k;goal.ty*=k;
}
function onStreet(){
  return o.districts&&goal.zoom===maxZoom()&&!!cityStreet(renderer?.districts?.current());
}
function turn(yaw,tilt){
  const eye=onStreet()&&centralView(goal).flight;
  goal.yaw=yaw;goal.tilt=clamp(tilt,o.outer&&o.hive&&goal.zoom<.84?23:4,90);
  if(eye){
    const next=centralView(goal).flight;
    goal.tx+=eye.ex-next.ex;goal.ty+=eye.ey-next.ey;
  }
  matchMode();dirty=true;
}
function moveByKey(dx,dy){
  if(!onStreet())return pan(dx*75,dy*75);
  const view=centralView(goal),step=1.65*view.r/20000000;
  pan(dx*step,dy*step*view.s);
}
// Follow a local drag through its last eased frame. A new destination
// or an existing flight must still use the normal travel clearance.
let panX,panY;
const followingPan=()=>goal.tx===panX&&goal.ty===panY;
function pan(dx,dy){
  const local=cam.zoom===goal.zoom&&
    (followingPan()||cam.tx===goal.tx&&cam.ty===goal.ty);
  const {r,a,s}=centralView(goal),c=Math.cos(a),b=Math.sin(a);
  goal.tx-=(dx*c+dy*b/s)/r;
  goal.ty-=(dy*c/s-dx*b)/r;
  constrain();
  if(local){panX=goal.tx;panY=goal.ty}
  matchMode();dirty=true;
}
function zoom(f,cx,cy,absolute=false){
  // Reciprocal wheel and pinch events can land a few ULPs below the
  // street limit. Keep the exact endpoint used by walking and the lens.
  const prev=goal.zoom,limit=maxZoom(),scaled=prev*f;
  const next=scaled>=limit*(1-64*Number.EPSILON)?limit:Math.max(minZoom(),scaled);
  const guided=o.outer&&o.hive&&Math.min(prev,next,cam.zoom)<.84;
  const v=cx==null||guided?null:centralView(goal);
  const p=v&&screenToDisk(v,cx,cy);
  goal.zoom=next;
  if(guided&&next>prev&&prev<.69&&next>.26){
    // Ratios of residual weights telescope across wheel/touch events.
    // A single large gesture and a series of small ones follow one course.
    const keep=hiveOrbit(next)/hiveOrbit(prev);
    if(keep){goal.tx*=keep;goal.ty*=keep}
    else goal.tx=goal.ty=0;
    goal.tilt+=(startingTilt()-goal.tilt)*(1-keep);
    const heading=nearestYaw(initialCamera.yaw,goal.yaw);
    goal.yaw=nearestYaw(goal.yaw+(heading-goal.yaw)*(1-keep),cam.yaw);
  }
  if(o.hive&&o.outer&&goal.zoom<.84)goal.tilt=Math.max(23,goal.tilt);
  if(p){
    const q=screenToDisk(centralView(goal),cx,cy);
    if(q&&Math.hypot(p[0]-q[0],p[1]-q[1])*v.r<innerHeight*1.35){
      goal.tx+=p[0]-q[0];goal.ty+=p[1]-q[1];
    }
  }
  constrain();matchMode();dirty=true;
}
function flyTo(lat,lon,span,tilt,code){
  selectedCode=code;
  Object.assign(o,{atlas:true,spin:0,marker:false});
  const [tx,ty]=Carto.xy(lat,lon),yaw=Carto.forward(lat,lon);
  Object.assign(goal,{tx,ty,tilt,yaw:nearestYaw(yaw,cam.yaw),zoom:1});
  goal.zoom=clamp(Math.min(innerWidth*.78,innerHeight*.55)/(centralView(goal).r*span),1.2,maxZoom());
  matchMode();dirty=true;closePanel(false);stage.focus({preventScroll:true});
}
function visitCountry(n){
  if(o.borders)prepareCountryPaths();
  o.lat=n.lat;o.lon=n.lon;
  flyTo(n.lat,n.lon,n.span*.0059,90,n.code);
  if(n.code==='ATA')notice(tr("Ice ring"));
}
function descend(){
  if(!gpu)return;
  const other=o.outer&&o.hive&&Math.hypot(goal.tx,goal.ty)*OUTER_RATIO>1.1;
  if((!other&&goal.zoom<2)||!tiled())flyTo(27.81,86.92,.025,23,null);
  goal.tilt=15;
  goal.zoom=clamp(innerHeight*.95/(centralView({...goal,zoom:1}).r*.00155),1,maxZoom());
  constrain();o.spin=0;matchMode();dirty=true;closePanel(false);
}
function landHere(){
  goal.tilt=12;goal.zoom=maxZoom();
  constrain();o.spin=0;matchMode();dirty=true;closePanel(false);
}
const cameraMoving=()=>cam.tilt!==goal.tilt||cam.yaw!==goal.yaw||
  cam.zoom!==goal.zoom||cam.tx!==goal.tx||cam.ty!==goal.ty;
// At full descent viewFrame gives D*sin(tilt) = streetHeight in metres.
// The horizontal offset needs no projection, terrain or city tile lookup.
function streetOffset(p){
  const run=streetHeight/(MODEL_RADIUS_KM*1000*Math.tan(p.tilt*RAD));
  return [run*Math.sin(p.yaw*RAD),run*Math.cos(p.yaw*RAD)];
}
function followCamera(dt){
  // The clearance and steering limits depend on each other. Integrate
  // only the camera against the latest target, without producing any
  // intermediate frames. Bound work even after a suspended process.
  const steps=Math.max(1,Math.min(600,Math.ceil(dt*30)));
  for(let i=0;i<steps;i++){
    advanceCamera(dt/steps);
    if(!cameraMoving())break;
  }
}
function advanceCamera(dt){
  // Absolute presets, sliders and tracking may supply a canonical bearing
  // after many free rotations. Keep the equivalent goal nearest the eye.
  const turnDelta=goal.yaw-cam.yaw;
  if(Math.abs(turnDelta)>180)goal.yaw-=360*Math.round(turnDelta/360);
  const overview=o.hive&&o.outer&&Math.min(cam.zoom,goal.zoom)<.84;
  // Large wheel bursts can request the entire approach in a single frame.
  // Limit angular travel even if the previous frame was unusually long.
  const steering=overview&&goal.zoom>cam.zoom&&goal.zoom>.26;
  // Enter the cell above the rim before lowering the nose to street level.
  let tilt=goal.tilt;
  if(o.hive&&o.outer&&goal.zoom>=2&&cam.zoom<2&&tilt<23)
    tilt+=(23-tilt)*(1-ease01((cam.zoom-.84)/1.16));
  const remaining=Math.max(Math.abs(goal.yaw-cam.yaw),2*Math.abs(tilt-cam.tilt));
  const dist=Math.hypot(goal.tx-cam.tx,goal.ty-cam.ty);
  // Measure steering error in camera-relative units. Small corrections
  // and reversals should follow the hand equally well at every altitude.
  // Keep the gentler response for long flights and large turns.
  const error=Math.max(dist*Math.min(cam.zoom,goal.zoom),remaining/55,2*Math.abs(Math.log(goal.zoom/cam.zoom)));
  const near=1-ease01((error-.16)/.68);
  const rate=overview?7.8:9.5;
  const t=reduced?1:1-Math.exp(-Math.min(dt,.19-.11*near)*(rate+(19-rate)*near));
  const angle=remaining?Math.min(t,Math.min(24,240*dt)/remaining):t;
  let speed=overview?Math.min(.16,dt*2.45):Math.min(.14,dt*3.4);
  // Keep enough of the approach in front of us to finish a large turn.
  if(steering&&remaining>24)speed=Math.min(speed,Math.log(.84/cam.zoom)*angle);
  // During a long flight lift off vertically until both locations are
  // within the same field of view. Derive the blend from the current
  // error so an interrupted flight needs no stale waypoint or timer.
  const panning=cam.zoom===goal.zoom&&followingPan();
  const walking=panning||goal.zoom===maxZoom()&&cam.zoom===goal.zoom&&dist*MODEL_RADIUS_KM<.15;
  const clearance=dist&&!walking?Math.max(minZoom(),.65*Math.min(innerWidth,innerHeight)/
    (dist*centralView({...goal,zoom:1}).r)):Infinity;
  const destination=Math.min(goal.zoom,clearance);
  const alignment=ease01((clearance/cam.zoom-.5)*2);
  // A return to the whole map has no intermediate point of interest.
  // Leave the departure coordinates fixed until the disk fits in view.
  const centering=goal.zoom<=1&&!goal.tx&&!goal.ty&&cam.zoom>goal.zoom;
  const travel=(steering?Math.min(.34,t):t)*alignment*
    (centering?1-ease01((cam.zoom-1)/2):1);
  // Over the pole, source and destination may coincide. Do not start a
  // compass correction while still looking down the street in that case.
  const approach=centering?1.5:goal.zoom*4;
  const bearing=angle*alignment*ease01((approach/cam.zoom-.5)*2);
  // Keep the horizon in view for the first few metres of lift-off.
  const pitch=destination<cam.zoom*.5?angle*ease01(Math.log2(streetZoom/cam.zoom)/8):angle;
  // When the aim swings around a pedestrian, interpolate the eye itself.
  // Interpolating aim and heading separately can carry it through a wall.
  let eyeX,eyeY;
  if(walking&&cam.zoom===streetZoom&&remaining&&!reduced&&(dist||streetLens)){
    const [x,y]=streetOffset(cam),[u,v]=streetOffset(goal);
    const dx=goal.tx+u-(cam.tx+x),dy=goal.ty+v-(cam.ty+y);
    // The lens can finish closing before the return turn settles.
    const fixed=Math.hypot(dx,dy)*MODEL_RADIUS_KM<1e-6;
    if(fixed||streetLens||onStreet()){
      eyeX=cam.tx+x+travel*dx;eyeY=cam.ty+y+travel*dy;
    }
  }
  for(const k of ['tx','ty','zoom','tilt','yaw']){
    if(eyeX!==undefined&&(k==='tx'||k==='ty'))continue;
    const b=k==='zoom'?destination:k==='tilt'?tilt:goal[k];
    const epsilon=(k==='tx'||k==='ty') ? .00005/Math.max(1,goal.zoom,cam.zoom) :
      k==='zoom'?Math.max(.000001,b*.00006):.001;
    // Two distant streets may have the same final zoom. First rise to
    // the clearance for this leg, even when the final zoom already matches.
    if(reduced)cam[k]=goal[k];
    else if(Math.abs(cam[k]-b)<epsilon)cam[k]=b;
    else if(k==='zoom')cam[k]*=Math.exp(clamp(Math.log(b/cam[k])*t,-speed,speed));
    else cam[k]+=(b-cam[k])*(k==='tx'||k==='ty'?travel:k==='yaw'?bearing:pitch);
  }
  if(eyeX!==undefined){
    const [x,y]=streetOffset(cam);
    cam.tx=eyeX-x;cam.ty=eyeY-y;
  }
  if(!panning||cam.tx===goal.tx&&cam.ty===goal.ty)panX=panY=undefined;
}
