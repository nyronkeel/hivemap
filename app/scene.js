'use strict';
const sceneText=typeof tr==="function"?tr:String;
const TAU=Math.PI*2, RAD=TAU/360;
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
function randomSeries(seed){
  return ()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
}
function layer(w,h,read=false){
  const n=document.createElement('canvas');
  n.width=w; n.height=h;
  return n.getContext('2d',{willReadFrequently:read});
}
// Inverse pinhole mapping for the small number of raster layers that
// don't go through WebGL. Use one reusable buffer, also for the CPU map.
function rasterLens(v,d){
  if(!v.flight?.D||v.c<1e-6)return null;
  const {x0,y0,D,R}=v.flight;
  const k=v.c/(D*R*d*v.s),ox=x0*d,oy=y0*d;
  const m=1/Math.max(.35,1-oy*k);
  return {ox,oy,m,k};
}
function projectRaster(g,image,{ox,oy,k,m}){
  const {width:w,height:h}=image;
  g.save();g.resetTransform();
  for(let y=0;y<h;y++){
    const t=y+.5-oy,den=1+k*t;
    if(den<=0)continue;
    const scale=1/(m*den),src=oy+t*scale;
    if(src<0||src>=h)continue;
    const step=scale/den;
    g.drawImage(image,ox*(1-scale),src-step*.5,w*scale,step,0,y,w,1);
  }
  g.restore();
}
function paintPlane(g,v,paint){
  const d=g.getTransform().a,lens=rasterLens(v,d);
  if(!lens)return paint(g,v);
  const {width:w,height:h}=g.canvas;
  const b=paintPlane.buffer??=layer(w,h);
  if(b.canvas.width!==w||b.canvas.height!==h){b.canvas.width=w;b.canvas.height=h}
  b.resetTransform();b.clearRect(0,0,w,h);b.scale(d,d);
  const {x0,y0}=v.flight,m=lens.m;
  paint(b,{...v,x:x0+(v.x-x0)/m,y:y0+(v.y-y0)/m,r:v.r/m});
  projectRaster(g,b.canvas,lens);
}
function glow(ctx,x,y,r,stops,ratio=1){
  ctx.save();ctx.translate(x,y);ctx.scale(1,ratio);
  let g=ctx.createRadialGradient(0,0,0,0,0,r);
  stops.forEach(([p,c])=>g.addColorStop(p,c));
  ctx.fillStyle=g;ctx.fillRect(-r,-r,r*2,r*2);
  ctx.restore();
}
function starfield(canvas){
  const ctx=canvas.getContext('2d'), w=canvas.width,h=canvas.height;
  const rand=randomSeries(12549);
  const W=Math.min(1060,w),H=Math.round(h*W/w);
  const buf=layer(W,H);
  let t=new Float32Array(65536);
  for(let i=0;i<t.length;i++)t[i]=rand();
  const noise=(x,y)=>{
    let X=Math.floor(x),Y=Math.floor(y), k=(X+256*Y)&65535;
    let u=x-X,v=y-Y;
    u=u*u*(3-2*u);v=v*v*(3-2*v);
    return (t[k]*(1-u)+t[(k+1)&65535]*u)*(1-v)+(t[(k+256)&65535]*(1-u)+t[(k+257)&65535]*u)*v;
  };
  const n=buf.createImageData(W,H),pix=n.data;
  for(let y=0,i=0;y<H;y++){
    for(let x=0;x<W;x++,i+=4){
      const u=x/W,v=y/H;
      let a=x/120+24,b=y/120+34,k=0,p=.46;
      for(let j=0;j<7;j++){
        k+=p*noise(a,b);
        let q=a*1.7-b*1.14;b=b*1.7+a*1.14;a=q;p*=.56;
      }
      const d=v-.72+.57*u+.055*Math.sin(u*6)+.28*(k-.5);
      const dust=Math.max(0,k-.27)*Math.exp(-16*d*d)*.65+Math.max(0,k-.36)*Math.exp(-126*d*d)*1.25;
      const l=dust*dust*1.6;
      const haze=(1-Math.abs(.5-u))*Math.max(0,1.1-v)*k;
      let grain=rand()*2.2-1;
      pix[i]=2+6*haze+30*l+grain;
      pix[i+1]=6+14*haze+61*l+grain;
      pix[i+2]=13+27*haze+106*l+grain;
      pix[i+3]=255;
    }
  }
  buf.putImageData(n,0,0);ctx.drawImage(buf.canvas,0,0,w,h);
  // The full cell has its own three-dimensional light field. Only the
  // isolated chart retains the static sky behind the map.
  canvas.chart=!o.outer;
  if(!canvas.chart)return;
  const dpr=canvas.width/innerWidth;
  ctx.save();ctx.scale(dpr,dpr);
  const width=w/dpr,height=h/dpr;
  Starlight.sky(ctx,width,height);
  ctx.restore();
}
// The same disk coordinates drive the terrain, labels, picking and sky.
function project(v,lat,lon,height=0,annotation=false) {
  const phi=(v.adjusted?Carto.forward(lat,lon):lon)*RAD;
  const r=v.adjusted?Carto.radius(lat):(90-lat)/180;
  return projectXY(v,r*Math.sin(phi),r*Math.cos(phi),height,lat,lon,annotation);
}
// A projected coordinate can lie on-screen even when the ray marcher
// has stopped in the sky. Limit annotations to the same camera frustum
// and reject features compressed into the last few pixels of the horizon.
function mapAnchor(v,lat,lon){return project(v,lat,lon,0,true)}
function projectXY(v,x,y,height=0,lat,lon,annotation=false){
  const c=Math.cos(v.a),s=Math.sin(v.a),f=v.flight;
  if(f?.D){
    const u=x-f.tx,w=y-f.ty,along=s*u+c*w;
    if(annotation&&f.blend>0&&u*u+w*w>6.25*f.D*f.D)return null;
    const h=(height||(f.gain?f.gain*heightAt(x,y,lat,lon):0))-f.z;
    const depth=1-(v.c*along+v.s*h)/f.D;
    if(annotation&&(depth<.003||f.blend>0&&v.c>0&&
       (v.s*f.D-h)*v.r/(depth*v.c)<Math.min(32,v.s*f.D*v.r*.58)))return null;
    if(depth<.003)return [-1e8,-1e8];
    return [f.x0+v.r*(c*u-s*w)/depth,f.y0+v.r*(v.s*along-v.c*h)/depth];
  }
  return [v.x+v.r*(c*x-s*y),v.y+v.r*((s*x+c*y)*v.s-height*v.c)];
}
function pickPoint(v,x,y){
  if(v.adjusted){
    const hit=screenToDisk(v,x,y,true);
    if(!hit)return;
    const r=Math.hypot(...hit);if(r>Carto.radius(-90))return;
    const lat=Carto.latitude(r);
    return {lat,lon:Carto.inverse(lat,Math.atan2(...hit)/RAD)};
  }
  const hit=screenToDisk(v,x,y);
  if(hit&&Math.hypot(...hit)<=1)return {lat:90-180*Math.hypot(...hit),lon:wrapX(Math.atan2(...hit)/Math.PI)*180};
}
const MODEL_RADIUS_KM=20000;
const domeZ=(o,r)=>o.domeKm/MODEL_RADIUS_KM*Math.sqrt(Math.max(0,1-(r/(o.radius/100))**2));
function orbitHeight(o,key,radius){
  const requested=o[key+'Km']/MODEL_RADIUS_KM;
  return Math.min(requested,.92*domeZ(o,radius));
}
// In the overview the pool of daylight follows the Sun in the plane of
// the chart. The near end of its ellipse reaches the seasonal polar
// circle, crossing the pole at the equinox. Leave longitude redistribution
// to the terrain and to local solar altitude during the descent.
const daylightAspect=.6;
function daylightEllipse(sun,atlas){
  const {lat,lon}=sun;
  const angle=(atlas?Carto.forward(lat,lon):lon)*RAD;
  const radius=atlas?Carto.radius(lat):(90-lat)/180;
  const reach=atlas?radius+Math.sign(lat)*Carto.radius(90-Math.abs(lat)):.5;
  const x=Math.sin(angle),y=Math.cos(angle);
  return {u:x*radius,w:y*radius,ax:x/reach,ay:y/reach};
}
function daylightAt(x,y,{u,w,ax,ay}){
  const dx=x-u,dy=y-w;
  const along=dx*ax+dy*ay,across=(dx*ay-dy*ax)*daylightAspect;
  return Math.max(-1,1-along*along-across*across);
}
function oval(ctx,x,y,r,s,style,line=1,start=0,end=TAU){
  ctx.beginPath();ctx.ellipse(x,y,r,r*s,0,start,end);
  ctx.lineWidth=line;ctx.strokeStyle=style;ctx.stroke();
}
// The silhouette of an ellipsoid is the projected circle of tangencies
// on a unit sphere. Its lower boundary also includes the near icy shore.
// Apply the same depth divide to the sky grid, orbital paths and bases.
const arcSamples=Array.from({length:128},(_,i)=>[Math.cos(TAU*i/128),Math.sin(TAU*i/128)]);
// Render the pending neighbours in the same camera as the glass. The
// geometry uses the actual shared divides, even at a three-way junction.
// Clip in homogeneous coordinates before projecting a face past the eye.
function drawLoadingCells(ctx,v,alpha,phase){
  if(alpha<=0)return;
  const [ox,oy,k,target]=Hive.lens(v),r=v.r;
  const ca=Math.cos(v.a),sa=Math.sin(v.a);
  const visible=Hive.frustum(v,innerWidth,innerHeight,[ox,oy,k,target]);
  const depth=cell=>sa*cell.x+ca*cell.y;
  const cells=Hive.cells.filter(c=>c.id&&visible(ca*c.x-sa*c.y,depth(c),2,2,0,2.4));
  cells.sort((a,b)=>depth(a)-depth(b));
  ctx.save();
  ctx.lineJoin='round';
  function ring(cell,scale,z){
    const path=new Path2D(),rim=cell.edge;
    let u,w,d;
    for(let i=-3;i<rim.length;i+=3){
      const p=rim[i<0?rim.length-3:i],x=cell.x+(p[0]-cell.x)*scale,y=cell.y+(p[1]-cell.y)*scale;
      const along=sa*x+ca*y,h=Hive.lift(x,y)+z;
      const a=v.x-ox+(ca*x-sa*y)*r,b=v.y-oy+(v.s*along-v.c*h)*r;
      const q=1-(along*v.c+h*v.s-target)*r*k;
      if(i>=0){
        if((q<.04)!==(d<.04)){
          const t=(.04-d)/(q-d);
          path.lineTo(ox+(u+(a-u)*t)/.04,oy+(w+(b-w)*t)/.04);
        }
        if(q>=.04)path.lineTo(ox+a/q,oy+b/q);
      }
      u=a;w=b;d=q;
    }
    path.closePath();
    return path;
  }
  for(const cell of cells){
    const t=(phase+.16*cell.ring+.031*cell.id)%1;
    const pulse=.5-.5*Math.cos(t*2*Math.PI);
    const floor=ring(cell,1,.02),rim=ring(cell,.95,.18);
    ctx.globalAlpha=alpha;
    ctx.fillStyle='#153854';ctx.fill(floor);
    ctx.strokeStyle='#5188a2';ctx.lineWidth=1;ctx.stroke(floor);
    ctx.fillStyle='#0a223a';ctx.fill(rim);
    ctx.strokeStyle='#9ceeff';ctx.stroke(rim);
    // A wave of light travels up each glass profile. It does not claim
    // to measure download progress and stays still with reduced motion.
    for(let j=1;j<=4;j++){
      const u=j/5;
      ctx.globalAlpha=alpha*(.11+.22*pulse);
      ctx.stroke(ring(cell,.95*Math.sqrt(1-u*u),.18+.86*u));
    }
    ctx.globalAlpha=alpha*(.3+.7*pulse);
    ctx.lineWidth=Math.min(2.4,.75+r*.012);
    ctx.strokeStyle='#75e6ff';
    ctx.stroke(ring(cell,.95*Math.sqrt(1-t*t),.18+.86*t));
  }
  ctx.restore();
}

function ringPath(ctx,v,radius,z=0){
  const {tx,ty,D,x0,y0}=v.flight;
  const ca=Math.cos(v.a),sa=Math.sin(v.a),h=z-v.flight.z;
  const across=ca*tx-sa*ty,along=sa*tx+ca*ty;
  let first=true;
  for(const [a,b] of arcSamples){
    const u=radius*a-across,t=radius*b-along;
    const scale=v.r/Math.max(.003,1-(v.c*t+v.s*h)/D);
    const x=x0+scale*u,y=y0+scale*(v.s*t-v.c*h);
    if(first)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    first=false;
  }
  ctx.closePath();
}
function ringStroke(ctx,v,radius,z,style,width){
  ctx.beginPath();ringPath(ctx,v,radius,z);ctx.lineWidth=width;ctx.strokeStyle=style;ctx.stroke();
}
// Carry the irregular Antarctic socket into the near-view sky layer.
// The cubic radial falloff matches innerCap. Survey lines and orbits
// remain in the original geographic projection.
function skyRim(o,x,y,s){
  return o.outer&&o.iceAnchor?1+s*s*(Hive.firstRadius(x,y)/OUTER_RATIO-1):1;
}
function skyRing(v,o,s,z,radius=o.radius*.01){
  const ring=new Path2D();
  for(const [x,y] of arcSamples){
    const r=radius*s*skyRim(o,x,y,s);
    ring.lineTo(...projectXY(v,x*r,y*r,z));
  }
  ring.closePath();
  return ring;
}
function skyStroke(ctx,v,o,s,z,style,width){
  ctx.lineWidth=width;ctx.strokeStyle=style;ctx.stroke(skyRing(v,o,s,z));
}
function domePath(v,o){
  const R=o.radius/100,H=o.domeKm/MODEL_RADIUS_KM;
  const f=v.flight,u=f.ex/R,t=f.ey/R,z=(f.z+f.D*v.s)/H;
  const d=Math.hypot(u,t,z),b=Math.hypot(u,t);
  if(d<=1)return;
  const ax=b?t/b:1,ay=b?-u/b:0,k=1/(d*d),r=Math.sqrt(1-k);
  // Only draw the tangent arc above the ground. Its two endpoints lie
  // on the ice at bearings azimuth ± acos(1/b). Close along the actual
  // near shore instead of bridging inlets with convex hull chords.
  const start=b>1?-Math.asin(clamp(z/(b*Math.sqrt(d*d-1)),0,1)):-Math.PI/2;
  const arc=new Path2D();
  for(let n=0;n<=128;n++){
    const a=start+(Math.PI-2*start)*n/128,x=Math.cos(a),y=Math.sin(a);
    const h=Math.max(0,z*k+r*y*b/d);
    const i=u*k+r*(ax*x+ay*y*z/d),j=t*k+r*(ay*x-ax*y*z/d);
    const rad=R*skyRim(o,i,j,Math.hypot(i,j));
    arc.lineTo(...projectXY(v,rad*i,rad*j,H*h));
  }
  if(b<=1)arc.closePath();
  const face=new Path2D(arc);
  if(b>1){
    const az=Math.atan2(t,u),half=Math.acos(1/b);
    for(let i=1;i<96;i++){
      const a=az+(1-i/48)*half,x=Math.cos(a),y=Math.sin(a);
      const radius=R*skyRim(o,x,y,1);
      face.lineTo(...projectXY(v,radius*x,radius*y));
    }
    face.closePath();
  }
  return {arc,face};
}
// Retire the silhouette before any vertex can pass behind the eye.
function skyExposure(v,o){
  const f=v.flight,along=Math.sin(v.a)*f.tx+Math.cos(v.a)*f.ty;
  const depth=f.D+v.c*along+v.s*f.z;
  const extent=Math.hypot(1.09*v.c*o.radius*.01,v.s*o.domeKm/MODEL_RADIUS_KM);
  return ease01((depth-extent-.01)/.19);
}
// The glow spans tens of pixels. Give it its own bounded buffer while
// moving under load, keeping the silhouette, grid and lights at full DPI.
let glowLayer;
function skyGlow(ctx,reduce){
  if(!reduce)return ctx;
  const {width,height}=ctx.canvas;
  const ratio=Math.min(.46,Math.sqrt(235000/(width*height)));
  const w=Math.max(1,Math.floor(width*ratio)),h=Math.max(1,Math.floor(height*ratio));
  if(!glowLayer)glowLayer=layer(w,h);
  if(!glowLayer||glowLayer.isContextLost?.())return ctx;
  const c=glowLayer.canvas;
  if(c.width!==w)c.width=w;
  if(c.height!==h)c.height=h;
  beginOverlay(glowLayer,innerWidth,innerHeight);
  return glowLayer;
}
function atmosphere(ctx,v,o,reduce=false){
  const fade=skyExposure(v,o);
  if(!fade)return;
  const shore=skyRing(v,o,1,0,1),outside=new Path2D(shore);
  outside.rect(-1,-1,innerWidth+2,innerHeight+2);
  const g=skyGlow(ctx,reduce&&v.r>Math.min(innerWidth,innerHeight)*.5);
  g.save();g.clip(outside,'evenodd');g.lineJoin='round';
  // A perspective-projected shoreline need not be an ellipse centred on
  // the chart. Both the atmospheric halo and the glass follow its path.
  if(o.atmosphere>0){
    g.globalAlpha=Math.min(1,o.atmosphere/100)*fade;
    const spread=clamp(v.r*.19,5,72);
    for(const [width,colour] of [[1,'#167edf0b'],[.60,'#279ce814'],[.27,'#46bcff1b'],[.10,'#55ccff24']]){
      g.lineWidth=spread*width;g.strokeStyle=colour;g.stroke(shore);
    }
  }
  const shape=o.dome&&domePath(v,o);
  const opacity=o.opacity*.01*fade;
  function edge(){
    ctx.shadowColor='#469bff';ctx.shadowBlur=12;
    ctx.strokeStyle='#9fdcff';ctx.lineWidth=1.6;ctx.stroke(shape.arc);
    ctx.shadowBlur=0;
  }
  if(shape){
    const {arc,face}=shape;
    g.globalAlpha=opacity;
    g.fillStyle='#2671b529';g.fill(face);
    if(g===ctx)edge();
    g.clip(face);
    const band=clamp(v.r*.15,6,56);
    for(const [width,colour] of [[1,'#4c9cef10'],[.55,'#56aaff1b'],[.23,'#75caff32'],[.08,'#9dddff5c']]){
      g.lineWidth=band*width;g.strokeStyle=colour;g.stroke(arc);
    }
  }
  if(g!==ctx){
    g.restore();
    // Bilinear reconstruction crosses the low-resolution shoreline.
    // Clip the enlarged glow to the same full-resolution mask as the arc.
    ctx.save();ctx.clip(outside,'evenodd');ctx.lineJoin='round';
    ctx.drawImage(g.canvas,0,0,innerWidth,innerHeight);
    if(!shape){ctx.restore();return}
    ctx.globalAlpha=opacity;
    edge();
    ctx.clip(shape.face);
  }else if(!shape){ctx.restore();return}
  if(o.meridians){
    for(let j=1;j<=6;j++){
      const b=j*Math.PI/14;
      skyStroke(ctx,v,o,Math.cos(b),o.domeKm/MODEL_RADIUS_KM*Math.sin(b),'#83c6ff43',.85);
    }
    for(let j=0;j<24;j++){
      const a=j*TAU/24,foot=skyRim(o,Math.sin(a),Math.cos(a),1)-1;
      ctx.beginPath();
      for(let k=0;k<=60;k++){
        const b=k*Math.PI/120;
        const s=Math.cos(b),rad=s*(1+foot*s*s)*o.radius/100;
        ctx.lineTo(...projectXY(v,rad*Math.sin(a),rad*Math.cos(a),o.domeKm/MODEL_RADIUS_KM*Math.sin(b)));
      }
      ctx.strokeStyle=Math.cos(a-v.a)<0?'#84c2ff42':'#a7d6ff63';ctx.lineWidth=.85;ctx.stroke();
    }
  }
  ctx.restore();
}
function grid(ctx,v,o){
  const {x,y,r,s,a}=v;
  if(o.grid&&!v.flight?.blend){
    ctx.save();
    for(let i=1;i<12;i++)
      ringStroke(ctx,v,v.adjusted?Carto.radius(90-i*15):i/12,0,i===6?'#90fff6e3':'#e0f7ff6b',i===6?1.4:.75);
    ctx.beginPath();
    for(let i=0;i<24;i++){
      ctx.moveTo(...projectXY(v,0,0));
      for(let lat=87;lat>=-90;lat-=3)ctx.lineTo(...project(v,lat,i*15-180));
    }
    ctx.lineWidth=.7;ctx.strokeStyle='#e2f5ff80';ctx.stroke();ctx.restore();
  }
  if(o.dome){
    ctx.save();ctx.globalAlpha=o.opacity*.01*skyExposure(v,o);
    // The contact is translucent and narrow enough for the ice to show through.
    ctx.shadowColor='#9ce1ff';ctx.shadowBlur=3;
    skyStroke(ctx,v,o,1,0,'#d7f6ff99',.95);
    ctx.restore();
  }
}
function drawSun(ctx,x,y,r,o,t){
  ctx.save();ctx.globalCompositeOperation='lighter';
  ctx.translate(x,y);
  let bloom=o.bloom/100;
  if(bloom>0){
    ctx.globalAlpha=Math.min(1,bloom);
    const p=1+.025*Math.sin(t*.8);
    glow(ctx,0,0,r*(6+4*bloom)*p,[[0,'#fff6dc'],[.085,'#ffb03f'],[.15,'#fc681986'],[.32,'#ff732036'],[.63,'#e174290f'],[1,'#ff914000']]);
    const rand=randomSeries(12281);
    ctx.save();ctx.rotate(t*.008);
    for(let j=0;j<115;j++){
      const a=rand()*TAU,d=r*(1.15+Math.pow(rand(),2)*3.2);
      ctx.rotate(a);
      let g=ctx.createLinearGradient(0,0,d,0);g.addColorStop(0,'#ff993529');g.addColorStop(1,'#ff8b1000');
      ctx.fillStyle=g;ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(d,rand()*r*.09);ctx.lineTo(d,-rand()*r*.08);ctx.fill();
    }
    ctx.restore();
    glow(ctx,0,0,r*7,[[0,'#ffe7aa95'],[.24,'#ffab3d47'],[1,'#f9933900']],.019);
    glow(ctx,0,0,r*2.7,[[0,'#ffc764'],[.3,'#ff9b27ae'],[.56,'#fa4a0019'],[1,'#fa650000']]);
  }
  ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
  const g=ctx.createRadialGradient(0,0,0,0,0,r);
  g.addColorStop(0,'#fff');g.addColorStop(.79,'#fffde1');g.addColorStop(.96,'#ffed96');g.addColorStop(1,'#ffd56d');
  ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.fillStyle=g;ctx.fill();
  ctx.restore();
}
function makeMoon(image){
  // Cache the lunar geography. Orbiting the camera moves the terminator
  // across the same craters, without rotating the texture or resampling it.
  const source=layer(800,400);source.drawImage(image,0,0,800,400);
  const src=source.getImageData(0,0,800,400).data;
  const n=192,ctx=layer(n,n),frame=ctx.createImageData(n,n),data=frame.data;
  const albedo=new Float32Array(n*n),depth=new Float32Array(n*n);
  for(let i=0;i<n*n;i++){
    const u=(i%n+.5)*2/n-1,v=(Math.floor(i/n)+.5)*2/n-1;
    const z=1-u*u-v*v;
    if(z<0)continue;
    const d=depth[i]=Math.sqrt(z);
    const j=(Math.floor(200+400*Math.asin(v)/Math.PI)*800+Math.floor(400+800*Math.atan2(u,d)/TAU))*4;
    albedo[i]=Math.max(16,src[j]*1.25-17);
    data[i*4+3]=255;
  }
  source.canvas.width=1;
  let lx=0,ly=0,lz=0;
  return function moon(ctxOut,x,y,r,phase,toward){
    // The observer supplies its own rotation. The chart supplies a
    // projected solar bearing, independent of waxing or waning.
    const side=Math.sin(TAU*phase),sz=-Math.cos(TAU*phase);
    const sx=toward?Math.abs(side)*toward[0]:side,sy=toward?Math.abs(side)*toward[1]:0;
    if(Math.hypot(sx-lx,sy-ly,sz-lz)>.002){
      lx=sx;ly=sy;lz=sz;
      for(let i=0;i<n*n;i++){
        if(!albedo[i])continue;
        const u=(i%n+.5)*2/n-1,v=(Math.floor(i/n)+.5)*2/n-1;
        const flux=Math.max(0,sx*u+sy*v+sz*depth[i]);
        const value=albedo[i]*(.17+1.3*Math.pow(flux,.42));
        data[i*4]=value*.96;data[i*4+1]=value;data[i*4+2]=value*1.08+7;
      }
      ctx.putImageData(frame,0,0);
    }
    ctxOut.save();ctxOut.globalAlpha*=.09+.91*(1+sz)*.5;
    glow(ctxOut,x,y,r*3.7,[[0,'#a4dbffd0'],[.24,'#89b1d744'],[1,'#638ad000']]);
    ctxOut.restore();
    ctxOut.drawImage(ctx.canvas,x-r,y-r,r*2,r*2);
    oval(ctxOut,x,y,r,1,'#d0e7ff70',.7);
  };
}
function lightBearing(from,to){
  const dx=to[0]-from[0],dy=to[1]-from[1],length=Math.hypot(dx,dy);
  return length>1e-8?[dx/length,dy/length]:[1,0];
}
function callout(ctx,v,p,name,r,dir,color){
  const [x,y]=p, z=innerWidth<620?.73:1;
  if(x+dir*(r+110*z)<0||x+dir*(r+110*z)>innerWidth)dir*=-1;
  const offset=y-30*z<(innerHeight<551?61:innerWidth<771?135:90)?30*z:-30*z;
  const sign=offset>0?1:-1;
  ctx.save();ctx.translate(x,y);ctx.scale(dir,1);
  ctx.beginPath();ctx.moveTo(r+7*z,5*z*sign);ctx.lineTo(r+32*z,offset);ctx.lineTo(r+42*z,offset);
  ctx.strokeStyle=color+'a6';ctx.lineWidth=.9;ctx.stroke();
  ctx.beginPath();ctx.arc(r+42*z,offset,2,0,TAU);ctx.fillStyle=color;ctx.fill();
  ctx.scale(dir,1);
  ctx.textAlign=dir<0?'right':'left';ctx.textBaseline='middle';
  ctx.font='550 '+(z===1?13:11)+'px Inter, sans-serif';
  ctx.shadowColor=color==='#6c2c02'||color==='#163c55'?'#fffee9':'#000';ctx.shadowBlur=4;
  ctx.fillText(name,dir*(r+52*z),offset);ctx.restore();
}
function foreground(ctx,v,o,sky,moon,t,time){
  grid(ctx,v,o);
  if(o.cities&&v.flight.scale<42)cityNames(ctx,v);
  if(o.polarNames&&o.atlas&&v.r>1800&&v.flight.scale<90){
    const labels=[[sceneText("Greenland"),79.8,-41],[sceneText("Ellesmere Island"),80.3,-78],[sceneText("Spitsbergen"),78.9,17],[sceneText("Franz Josef Land"),80.5,55],
      [sceneText("Novaya Zemlya"),74,57],[sceneText("Alaska"),67,-151],[sceneText("Canada"),67,-113],[sceneText("Iceland"),65,-19],[sceneText("Siberia"),68,115],[sceneText("Taymyr"),74,99],[sceneText("Chukotka"),67,173],[sceneText("Scandinavia"),68,19]];
    if(v.r>2050){
      for(const {name,lat,lon,shape} of rareIslands){
        if(!shape||o.lost)labels.push([name,lat,lon,true]);
      }
    }
    ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='570 12px Inter, sans-serif';
    ctx.fillStyle='#fff';ctx.strokeStyle='#061220ab';ctx.lineWidth=3.5;ctx.lineJoin='round';
    const used=[];
    for(const [name,lat,lon,historical] of labels){
      if(o.names&&selectedCode&&NATIONS.some(n=>n.code===selectedCode&&n.name===name))continue;
      ctx.fillStyle=historical?'#ffdb8c':'#f6fcff';
      const p=mapAnchor(v,lat,lon),w=ctx.measureText(name).width+14;
      if(!p)continue;
      if(historical)p[1]-=Math.min(38,10+v.r*.0015);
      const phone=innerWidth<771&&innerHeight>550;
      if(p[0]<w/2||p[0]>innerWidth-w/2||p[1]<(phone?155:85)||p[1]>innerHeight-(phone?260:125))continue;
      if(!phone&&p[1]>innerHeight-185&&p[0]>innerWidth-360)continue;
      if(used.some(([x,y,a])=>Math.abs(p[0]-x)<(a+w)/2&&Math.abs(p[1]-y)<20))continue;
      ctx.strokeText(name,...p);ctx.fillText(name,...p);used.push([...p,w]);
    }
    ctx.restore();
  }
  const obs=mapAnchor(v,o.lat,o.lon);
  const pos={};
  if(o.marker&&obs){
    ctx.save();
    const [x,y]=obs;
    ctx.shadowColor='#00151e';ctx.shadowBlur=5;
    oval(ctx,x,y,9,1,'#70fff2',1.6);
    ctx.beginPath();ctx.arc(x,y,4,0,TAU);ctx.fillStyle='#edfffa';ctx.fill();
    ctx.restore();
  }
  const points=[];
  let sunlight;
  for(const key of ['sun','moon']){
    if(!o[key]&&(key!=='sun'||!o.moon))continue;
    const b=sky[key],isSun=key==='sun';
    const radius=v.adjusted?Carto.radius(b.lat):(90-b.lat)/180;
    const altitude=orbitHeight(o,key,radius),p=project(v,b.lat,b.lon,altitude);
    if(isSun)sunlight=p;
    if(!o[key])continue;
    const size=Math.max(7,Math.min(v.r,innerHeight*.83)*(isSun?.042:.036))*o[key+'Size']/100;
    const col=isSun?'#ffda92':'#d6ecff';
    if(o.orbits){
      ctx.save();
      ctx.setLineDash(isSun?[]:[3,5]);
      ringStroke(ctx,v,radius,altitude,col+(isSun?'70':'95'),.95);
      ctx.restore();
    }
    if(o.marker&&obs&&o.rays){
      ctx.save();ctx.beginPath();ctx.moveTo(...obs);ctx.lineTo(...p);
      ctx.strokeStyle=col+'cf';ctx.setLineDash([6,4]);ctx.stroke();ctx.restore();
    }
    points.push({p,key,isSun,size,col});
    pos[key]=[...p,size];
  }
  for(const {p,isSun,size} of points){
    if(p[0]<-size*10||p[0]>innerWidth+size*10||p[1]<-size*10||p[1]>innerHeight+size*10)continue;
    if(isSun)drawSun(ctx,...p,size,o,t);
    else moon(ctx,...p,size,o.autoPhase?sky.phase:o.phase/100,lightBearing(p,sunlight));
  }
  if(o.extra&&o.outer&&pos.moon){
    const [x,y,size]=pos.moon,angle=TAU*(sky.phase*8+time/86400000);
    const sx=x+size*2*Math.cos(angle),sy=y+size*1.6*Math.sin(angle);
    ctx.save();ctx.beginPath();ctx.fillStyle='#061123';ctx.arc(sx,sy,.64*size,0,TAU);ctx.fill();
    ctx.strokeStyle='#c7dcff99';ctx.stroke();ctx.restore();
    if(o.labels&&v.r>220){
      ctx.save();ctx.shadowColor='#030916';ctx.shadowBlur=6;ctx.fillStyle='#eef7ff';ctx.font='500 12px Inter,sans-serif';
      ctx.fillText(sceneText("Anubis"),sx+size*.7,sy+size+7);ctx.restore();
    }
  }
  if(o.labels)for(const {p,isSun,size,col} of points){
    const dir=points.length<2?(p[0]<v.x?-1:1):(isSun===(points[0].p[0]<points[1].p[0])?-1:1);
    callout(ctx,v,p,o.extra&&o.outer?(isSun?sceneText("Sol"):sceneText("Set")):(isSun?sceneText("Sun"):sceneText("Moon")),size,dir,col);
  }
  return pos;
}

// Chart x, y, framing span and optional minimum label radius in pixels.
const rimGroups=[
  {title:sceneText("Beyond the first ring"),places:[
    [sceneText("Aten"),335,316,130],[sceneText("Geminia"),567,320,100],
    [sceneText("Pitatia"),609,483,96],[sceneText("Thoth"),335,534,102,255]
  ]},
  {title:sceneText("Beyond the second ring"),places:[
    [sceneText("Asgard"),195,203,228],[sceneText("Anubis"),418,175,90,255],
    [sceneText("Lemuria"),655,136,140],[sceneText("Formosa Ultima"),715,289,90,490],
    [sceneText("Eden"),788,393,57,350],[sceneText("Terra Nova"),797,523,158,450],
    [sceneText("Amun-Ra"),726,527,197],[sceneText("Horus"),630,677,99,255],
    [sceneText("Glaria"),460,757,108],[sceneText("Scylla"),372,690,117,390],
    [sceneText("Veldrom"),184,549,108,355],[sceneText("Aiwass"),126,463,112]
  ]},
  {title:sceneText("Far ocean"),places:[
    [sceneText("Mu"),795,651,110,275],[sceneText("Atlantis"),548,827,120,455]
  ]}
];
const rimPlaces=rimGroups.flatMap(group=>group.places);
function rimPoint(u,v,r){
  const radius=Hive.chartRadius(u,v,r)/OUTER_RATIO;
  return [u*radius,v*radius];
}
function rimPosition(x,y){
  x-=444;y-=447;
  const d=Math.hypot(x,y);
  return d?rimPoint(x/d,y/d,d/448):[0,0];
}
function outerFeatures(ctx,v,o,time){
  if(!o.outer||!(o.realmLabels||o.currents||o.extra))return;
  const {x,y,s}=v,r=v.r/OUTER_RATIO;
  const overhead=!v.flight.blend;
  ctx.save();
  if(o.currents&&overhead){
    const shift=time/86400000*TAU;
    for(const rad of [.69,.394]){
      let dir=rad>.5?-1:1;
      for(let j=0;j<12;j++){
        let angle=j*TAU/12+dir*shift;
        const arc=rad>.5?.14:.18;
        const point=t=>projectXY(v,...rimPoint(Math.cos(t-v.a),Math.sin(t-v.a),rad));
        ctx.save();
        ctx.strokeStyle='#ff9975d9';ctx.lineWidth=clamp(r*.004,1.3,4);
        ctx.beginPath();
        for(let i=8;i>=0;i--)ctx.lineTo(...point(angle-dir*arc*i/8));
        ctx.stroke();
        const [px,py]=point(angle),[ax,ay]=point(angle-dir*.01);
        ctx.translate(px,py);ctx.rotate(Math.atan2(py-ay,px-ax));
        ctx.beginPath();ctx.moveTo(-7,-5);ctx.lineTo(0,0);ctx.lineTo(-7,5);ctx.stroke();
        ctx.restore();
      }
    }
  }
  if(o.realmLabels&&r>116&&v.flight.scale<100){
    ctx.save();
    const mobile=innerWidth<=770&&innerHeight>550,short=innerHeight<=550;
    const top=short?58:mobile?140:87,bottom=innerHeight-(short?73:mobile?218:121);
    ctx.shadowColor='#030c18';ctx.shadowBlur=3;
    ctx.font='620 '+clamp(10+r/150,11,15)+'px Inter, sans-serif';
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
    ctx.lineWidth=3.5;ctx.strokeStyle='rgba(2,15,31,.87)';
    const labels=[],candidates=[];
    for(const [text,cx,cy,,min=0] of rimPlaces){
      if(r<min)continue;
      const point=projectXY(v,...rimPosition(cx,cy),0,undefined,undefined,true);
      if(!point)continue;
      const [px,py]=point;
      if(py<top||py>bottom||px<0||px>innerWidth)continue;
      const half=ctx.measureText(text).width/2+6;
      if(px<half||px>innerWidth-half)continue;
      if(!mobile&&Math.abs(py-innerHeight*.48)<180&&(px-half<92||px+half>innerWidth-98))continue;
      if(mobile&&py<199&&(px-half<77||px+half>innerWidth-165))continue;
      const dist=Math.hypot(px-v.flight.x0,py-v.flight.y0);
      candidates.push({text,px,py,half,dist});
    }
    // At close range, prioritise the destination above nearby peninsulas.
    if(r>innerWidth*.55)candidates.sort((a,b)=>a.dist-b.dist);
    for(const {text,px,py,half} of candidates){
      if(labels.some(([x,y,d])=>Math.abs(px-x)<d+half&&Math.abs(py-y)<22))continue;
      labels.push([px,py,half]);
      ctx.fillStyle='#ffe3a7';
      ctx.strokeText(text,px,py);ctx.fillText(text,px,py);
    }
    ctx.restore();
  }
  if(o.extra&&overhead){
    let t=time/86400000*TAU;
    const orbit=(a,r)=>projectXY(v,...rimPoint(Math.cos(a),Math.sin(a),r));
    const bol=orbit(-t+5.23,.69),yah=orbit(-t+2.94,.395);
    const size=clamp(r*.015,4,30);
    drawSun(ctx,...bol,size,{bloom:60},t);
    glow(ctx,...yah,size*3,[[0,'#fff'],[.32,'#f1f8ff'],[.34,'#cbeaff66'],[1,'#a8c8ed00']]);
    ctx.fillStyle='#020515';ctx.beginPath();
    ctx.arc(yah[0]+size*2*Math.cos(t*2),yah[1]+size*1.35*Math.sin(t*2),size*.69,0,TAU);ctx.fill();
    if(o.labels){
      ctx.font='550 12px Inter,sans-serif';ctx.fillStyle='#fff';ctx.textAlign='center';
      ctx.fillText(sceneText("Bol"),bol[0],bol[1]-size-9);ctx.fillText(sceneText("Yah"),yah[0],yah[1]-size-9);
    }
  }
  ctx.restore();
}

function cityNames(ctx,v){
  const list=[
    [sceneText("Kyiv"),50.45,30.52],[sceneText("New York"),40.71,-74.01],[sceneText("Beijing"),39.90,116.41],
    [sceneText("Cairo"),30.04,31.24],[sceneText("Sydney"),-33.87,151.21],[sceneText("Lima"),-12.05,-77.04],
    [sceneText("Tokyo"),35.68,139.76],[sceneText("Reykjavík"),64.15,-21.94],[sceneText("Cape Town"),-33.93,18.42],
    [sceneText("London"),51.51,-.13],[sceneText("Delhi"),28.61,77.21],[sceneText("Mexico City"),19.43,-99.13],
    [sceneText("Moscow"),55.76,37.62],[sceneText("Paris"),48.86,2.35],[sceneText("Los Angeles"),34.05,-118.24],
    [sceneText("Buenos Aires"),-34.60,-58.38],[sceneText("Singapore"),1.29,103.85],[sceneText("Lagos"),6.52,3.38],
    [sceneText("Anchorage"),61.22,-149.9],[sceneText("Yakutsk"),62.03,129.73],[sceneText("Nairobi"),-1.29,36.82]
  ];
  ctx.save();ctx.font='550 12px Inter,sans-serif';ctx.textBaseline='middle';
  ctx.shadowColor='#000';ctx.shadowBlur=4;ctx.fillStyle='#fff';ctx.strokeStyle='#031732ab';ctx.lineWidth=3;
  const boxes=[];
  for(const [name,lat,lon] of list){
    const point=mapAnchor(v,lat,lon);
    if(!point)continue;
    const [x,y]=point,width=ctx.measureText(name).width+14;
    if(x<-10||y<0||x+width>innerWidth||y>innerHeight)continue;
    if(boxes.some(([u,w,l])=>Math.abs(y-w)<20&&x<u+l&&x+width>u))continue;
    boxes.push([x,y,width]);
    ctx.beginPath();ctx.arc(x,y,2,0,TAU);ctx.stroke();ctx.fill();
    ctx.strokeText(name,x+6,y);ctx.fillText(name,x+6,y);
  }
  ctx.restore();
}

// Project the real shelf before its material and full mesh arrive. Keep
// the central opening clear, even when a face crosses the near plane.
function drawLoadingRim(ctx,v,alpha,phase){
  const [ox,oy,k,target]=Hive.lens(v),{x,y,r}=v;
  const project=rockProjector(v,{width:innerWidth,height:innerHeight},1024,(x-ox)/r,(y-oy)/r,k*r,target);
  const rows=hiveContours();
  let [lower,upper]=drawLoadingRim.edges??=rows.slice(0,2).map(row=>new Float64Array(row.length/3*4));
  project(rows[0],lower);
  ctx.save();
  ctx.translate(x,y);ctx.scale(r,r);
  ctx.lineWidth=.85/r;
  for(let j=1;j<rows.length;j++){
    project(rows[j],upper);
    const band=new Path2D();
    if(rockStrip(band,lower,upper)){
      const sweep=Math.pow(.5+.5*Math.cos(TAU*(phase-j/rows.length)),5);
      ctx.globalAlpha=alpha*(.8+.16*sweep);
      ctx.fillStyle=j%2?'#10304a':'#143a57';
      ctx.fill(band);
      ctx.beginPath();
      for(let i=0,p=upper.length-4;i<upper.length;p=i,i+=4){
        if(upper[p+2]<.04||upper[i+2]<.04||upper[p+3]&upper[i+3])continue;
        ctx.moveTo(upper[p]/upper[p+2],upper[p+1]/upper[p+2]);
        ctx.lineTo(upper[i]/upper[i+2],upper[i+1]/upper[i+2]);
      }
      ctx.globalAlpha=alpha*(.16+.75*sweep);
      ctx.strokeStyle='#89e9ff';ctx.stroke();
    }
    const tmp=lower;lower=upper;upper=tmp;
  }
  // Beyond the crest, outline the same staggered colonies as the stone
  // shader. Clip to the actual lip so none can cover the inner worlds.
  const extent=alpha*(1-ease01((v.zoom-.11)/.055));
  if(extent>0){
    const outside=new Path2D();
    outside.rect(-x/r,-y/r,innerWidth/r,innerHeight/r);
    for(let i=0;i<lower.length;i+=4){
      if(lower[i+2]<.04){ctx.restore();return}
      const u=lower[i]/lower[i+2],w=lower[i+1]/lower[i+2];
      if(i)outside.lineTo(u,w);else outside.moveTo(u,w);
    }
    outside.closePath();ctx.clip(outside,'evenodd');
    ctx.globalAlpha=extent*.95;ctx.fillStyle='#091e33';ctx.fill(outside,'evenodd');
    const row=new Float32Array(18),corners=new Float64Array(24);
    const visible=Hive.frustum(v,innerWidth,innerHeight,[ox,oy,k,target]);
    const ca=Math.cos(v.a),sa=Math.sin(v.a);
    for(let j=-5;j<=5;j++)for(let i=-6;i<=6;i++){
      const u=23*(i+.5*j),w=23*.8660254*j,d=Math.hypot(u,w);
      if(!d||d>101||!visible(ca*u-sa*w,sa*u+ca*w,11,11,2,4.4))continue;
      const pulse=.5+.5*Math.cos(TAU*(phase-d/69));
      for(let n=0;n<3;n++){
        const radius=10.6-n*(1.15+.24*pulse);
        for(let l=0;l<6;l++){
          const a=TAU*(l+.5)/6;
          row[3*l]=u+radius*Math.cos(a);
          row[3*l+1]=w+radius*Math.sin(a);
          row[3*l+2]=4.2-n*.85;
        }
        project(row,corners);
        ctx.beginPath();
        for(let l=0;l<24;l+=4){
          if(corners[l+2]<.04)break;
          ctx.lineTo(corners[l]/corners[l+2],corners[l+1]/corners[l+2]);
          if(l===20){
            ctx.closePath();ctx.globalAlpha=extent*(.16+.2*pulse)/(n+1);
            ctx.stroke();
          }
        }
      }
    }
  }
  ctx.restore();
}
