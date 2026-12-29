'use strict';
// Keep one transparent bitmap in CSS-pixel coordinates. An animation of
// the lighting, clock or clouds never invalidates the vector cartography.
function drawCountries(ctx,v,o,highlight){
  if(v.adjusted&&v.flight.scale>=32&&(o.borders||o.cities))drawUrbanAreas(ctx,v,o);
  if(!(o.borders||o.names)||(!v.adjusted||v.r<=1000&&!highlight||v.flight.scale>150)){
    const old=drawCountries.cache;
    if(old){old.ctx.canvas.width=1;drawCountries.cache=null}
    return;
  }
  const width=innerWidth,height=innerHeight;
  const dpr=Math.min(Math.abs(ctx.getTransform().a)||1,Math.sqrt(2350000/(width*height)));
  const w=Math.max(1,Math.round(width*dpr)),h=Math.max(1,Math.round(height*dpr));
  const t=highlight?1:Math.min(1,(v.r-1000)/350);
  if(o.moving){
    // Every camera pose would invalidate the full transparent overlay.
    // Use the existing foreground canvas for labels during the flight.
    if(o.names){
      ctx.save();ctx.globalAlpha*=t*t*(3-2*t);ctx.lineJoin='round';ctx.lineCap='round';
      countryLabels(ctx,v,width,height,o,highlight);ctx.restore();
    }
    return;
  }
  // WebGL bakes borders into the terrain. The fallback needs them here,
  // even when a context loss leaves the camera completely unchanged.
  const key=[gpu,!gpu&&o.borders&&countryLines.version,width,height,w,h,v.x,v.y,v.r,v.a,v.s,v.flight.gain,v.flight.z,
    o.borders,o.names,o.polarNames,highlight,document.fonts?.status].join('/');
  let cache=drawCountries.cache;
  if(!cache){
    cache=drawCountries.cache={ctx:layer(w,h),key:null};
    cache.ctx.canvas.addEventListener('contextrestored',()=>{cache.key=null;dirty=true});
  }
  const g=cache.ctx,c=g.canvas;
  if(cache.key!==key){
    if(c.width!==w||c.height!==h){c.width=w;c.height=h}
    g.setTransform(w/width,0,0,h/height,0,0);
    g.clearRect(0,0,width,height);
    g.lineJoin='round';g.lineCap='round';
    if(o.borders&&!gpu){
      if(v.s===1||!v.flight.D)countryLines(g,v,width,height);
      else paintPlane(g,v,(target,view)=>countryLines(target,view,width,height));
    }
    if(o.names)countryLabels(g,v,width,height,o,highlight);
    cache.key=key;
  }
  ctx.save();
  ctx.globalAlpha*=t*t*(3-2*t);
  ctx.drawImage(c,0,0,width,height);
  ctx.restore();
}

// Binary ALS1 layout is shared with source/pack-borders.cjs. Views into
// a single backing buffer avoid allocating a JavaScript object per vertex.
function readCountryLines(bytes){
  if(bytes.byteLength<16||bytes.byteLength%4)throw Error('Truncated country lines');
  const ints=new Uint32Array(bytes),values=new Float32Array(bytes);
  if(ints[0]===0x414c5331){
    // The pack is little-endian. Swap once on a big-endian machine.
    const view=new DataView(bytes);
    for(let i=0;i<ints.length;i++)ints[i]=view.getUint32(i*4,true);
  }
  const [signature,borders,coasts,points]=ints;
  const count=borders+coasts,offset=4+count*6;
  if(signature!==0x31534c41||!borders||!coasts||offset+points*2!==ints.length)
    throw Error('Invalid country line header');
  let next=0;
  for(let i=4;i<offset;i+=6){
    if(ints[i]!==next||ints[i+1]<2||!(values[i+2]<=values[i+4]&&values[i+3]<=values[i+5]))
      throw Error('Invalid country line index');
    next+=ints[i+1];
  }
  if(next!==points)throw Error('Invalid country line length');
  return {ints,values,offset,borders,count,paths:new Array(count)};
}
async function countryLineBuffer(){
  let encoded;
  if(typeof atlasAsset==='function')encoded=atlasAsset('lines');
  else{
    if(location.protocol!=='file:'){
      // The binary is 1.5 MiB. Give a body already in flight its own
      // deadline instead of discarding it nine seconds after departure.
      for(let attempt=0;attempt<2;attempt++){
        const request=new AbortController(),cancel=()=>request.abort();
        let timer=setTimeout(cancel,9000);
        try{
          const res=await fetch('terrain/base/lines.bin',{signal:request.signal});
          if(!res.ok){await res.body?.cancel();break}
          clearTimeout(timer);
          timer=setTimeout(cancel,30000);
          return await res.arrayBuffer();
        }catch(error){
          // A denied or unsupported binary should use the sidecar directly.
          if(!request.signal.aborted&&error?.name!=='TimeoutError')break;
        }finally{clearTimeout(timer)}
      }
    }
    await atlasScript('terrain/base/lines.js');
    encoded=globalThis.atlasPackedLines;
    delete globalThis.atlasPackedLines;
  }
  if(!encoded)throw Error('Missing country lines');
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(encoded).buffer;
  const raw=atob(encoded),out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
  return out.buffer;
}
let countryRequest,countryData,countryRetry=0;
function prefetchCountryPaths(view,destination){
  if(countryData||countryRequest||!destination?.adjusted||destination.r<=1000)return;
  const target=destination.flight;
  // A flight ending at street level crosses the country band on the way.
  // Don't queue a world download for a local pan or a neighboring cell.
  if(Math.min(view.flight.scale,target.scale)<150&&Math.hypot(target.tx,target.ty)*OUTER_RATIO<.65)
    prepareCountryPaths();
}
function prepareCountryPaths(){
  if(!countryRequest&&performance.now()>=countryRetry){
    countryRequest=countryLineBuffer().then(buffer=>{
      countryData=readCountryLines(buffer);
      // Refresh both the terrain mosaic and the fallback overlay even if
      // the camera is stationary and the simulation clock is paused.
      countryLines.version++;dirty=true;
      return true;
    }).catch(error=>{
      countryRequest=null;countryRetry=performance.now()+5000;
      console.warn('Country lines',error);
      return false;
    });
  }
  return countryRequest||Promise.resolve(false);
}
// The map is drawn at the same scale while panning or rotating. Cache
// paths per scale range and keep the original coordinates and endpoints.
function borderPath(values,first,last,error){
  const path=new Path2D();
  path.moveTo(values[first],values[first+1]);
  if(!error||last-first<=6){
    for(let i=first+2;i<=last;i+=2)path.lineTo(values[i],values[i+1]);
    return path;
  }
  // Bound the deviation from every chord, including reflex bends and
  // closed islands. Iterating avoids recursion on long shorelines.
  const ends=[last];
  if(values[first]===values[last]&&values[first+1]===values[last+1]){
    ends.push(first+2*((last-first)>>2));
  }
  while(ends.length){
    const end=ends[ends.length-1],x=values[first],y=values[first+1];
    const u=values[end]-x,v=values[end+1]-y,d=u*u+v*v;
    let far=error*error,cut=0;
    for(let i=first+2;i<end;i+=2){
      const dx=values[i]-x,dy=values[i+1]-y;
      const t=d?Math.min(1,Math.max(0,(dx*u+dy*v)/d)):0;
      const a=dx-t*u,b=dy-t*v,s=a*a+b*b;
      if(s>far){far=s;cut=i}
    }
    if(cut)ends.push(cut);
    else{
      path.lineTo(values[end],values[end+1]);
      first=ends.pop();
    }
  }
  return path;
}
countryLines.version=0;
function countryLines(g,v,width,height,region){
  if(!countryData){prepareCountryPaths();return}
  const {ints,values,offset,borders,count,paths}=countryData;
  // Seven levels per source path at most. Bound deviation in backing
  // pixels (including high-DPI overlays), then use exact data at street zoom.
  const transform=g.getTransform();
  const density=Math.max(1,Math.hypot(transform.a,transform.b||0),Math.hypot(transform.c||0,transform.d||0));
  const level=Math.min(16,Math.max(10,Math.ceil(Math.log2(v.r*density))));
  const tolerance=level<16?.25/2**level:0;
  // Transform the viewport into map coordinates for a conservative bounds
  // check, including the rotated 2D view. Pad by the widest stroke.
  const cos=Math.cos(v.a),sin=Math.sin(v.a),sy=Math.max(v.s,1e-6);
  const hw=(region?.w??width)*.5,hh=(region?.h??height)*.5;
  const x=((region?.x??0)+hw-v.x)/v.r,y=((region?.y??0)+hh-v.y)/(v.r*sy);
  const cx=x*cos+y*sin,cy=y*cos-x*sin;
  const dx=(hw+2)/v.r,dy=(hh+2)/(v.r*sy);
  const rx=Math.abs(cos)*dx+Math.abs(sin)*dy,ry=Math.abs(sin)*dx+Math.abs(cos)*dy;
  g.save();g.translate(v.x,v.y);g.scale(v.r,v.r*v.s);g.rotate(v.a);
  g.lineJoin='round';g.lineCap='round';
  for(let id=v.r>=3400?1:0;id>=0;id--){
    const visible=[];
    for(let k=id?borders:0,end=id?count:borders;k<end;k++){
      const i=4+6*k;
      const l=values[i+2],t=values[i+3],r=values[i+4],b=values[i+5];
      if(r<cx-rx||l>cx+rx||b<cy-ry||t>cy+ry)continue;
      if(b<-.83||(l+r)**2+(t+b)**2>4*.84*.84)continue;
      const cache=paths[k]??=[];
      let path=cache[level-10];
      if(!path){
        const first=offset+2*ints[i],last=first+2*ints[i+1]-2;
        path=borderPath(values,first,last,tolerance);
        cache[level-10]=path;
      }
      visible.push(path);
    }
    if(!id){g.strokeStyle='rgba(2,14,30,.63)';g.lineWidth=2.15/v.r;for(const path of visible)g.stroke(path)}
    g.strokeStyle=id?'rgba(152,238,246,.33)':'rgba(248,246,224,.9)';
    g.lineWidth=(id?.72:1)/v.r;for(const path of visible)g.stroke(path);
  }
  g.restore();
}

function labelArea(width,height){
  const mobile=width<=770&&height>550,short=height<=550;
  const top=short?(width<=540?114:74):mobile?138:96;
  const bottom=height-(short?94:mobile?222:134);
  return (x,y,half=0)=>{
    if(x<half||x>width-half||y<top||y>bottom)return false;
    if(mobile)return y>=202||(x-half>78&&x+half<width-168);
    return Math.abs(y-height*.48)>190||(x-half>110&&x+half<width-110);
  };
}
function countryLabels(g,v,width,height,o,highlight){
  const visible=labelArea(width,height);
  const skipPolar=o.polarNames&&v.r>1800;
  const boxes=[];
  g.textAlign='center';g.textBaseline='middle';
  g.lineWidth=3.8;g.strokeStyle='rgba(2,15,31,.91)';
  g.shadowColor='#030c18';g.shadowBlur=3;
  function draw(n,selected){
    if(n.code==='ATA'||(!selected&&skipPolar&&['GRL','ISL','CAN','SJM'].includes(n.code)))return;
    const p=mapAnchor(v,n.lat,n.lon);
    if(!p||!Number.isFinite(p[0]+p[1]))return;
    const x=p[0],y=p[1];
    if(!visible(x,y))return;
    const q=project(v,n.lat+.05,n.lon);
    if(!q||!Number.isFinite(q[0]+q[1]))return;
    const span=n.span*Math.hypot(q[0]-x,q[1]-y)*20;
    if(!selected&&span<31)return;
    const size=selected?16:span>220?15:span>90?13:12;
    g.font=(selected?'720 ':'590 ')+size+'px Inter, sans-serif';
    const half=g.measureText(n.name).width*.5+7;
    if(!visible(x,y,half)||(!selected&&span<half*1.1))return;
    if(boxes.some(b=>Math.abs(x-b[0])<half+b[2]&&Math.abs(y-b[1])<24))return;
    boxes.push([x,y,half]);
    g.fillStyle=selected?'#8af3ff':'#f5fbff';
    g.strokeText(n.name,x,y);g.fillText(n.name,x,y);
    if(selected){
      g.beginPath();g.moveTo(x-11,y+13);g.lineTo(x+11,y+13);
      g.lineWidth=3.8;g.stroke();
      g.lineWidth=1.8;g.strokeStyle='#8af3ff';g.stroke();
      g.lineWidth=3.8;g.strokeStyle='rgba(2,15,31,.91)';
    }
  }
  // Reserve the selected caption first. All remaining entries are already
  // ordered by decreasing geographic extent in nations.js.
  const chosen=highlight&&NATIONS.find(n=>n.code===highlight);
  if(chosen)draw(chosen,true);
  for(const n of NATIONS)if(n!==chosen)draw(n,false);
}

// The foreground canvas sits above the terrain and atmosphere. Fade ink
// towards the horizon using the actual lens, including a shifted centre.
// One gradient per ink keeps both paths batched and the dash pattern intact.
function urbanInk(ctx,v,rgb,opacity){
  const f=v.flight;
  const tint=k=>'rgba('+rgb+','+opacity*k+')';
  if(!(f.D>0)||v.s>=.999)return tint(1);
  const focal=v.r*f.D,gradient=ctx.createLinearGradient(0,0,0,innerHeight);
  const tilt=.35+.65*ease01((v.s-.43)/.48),top=ease01((v.s-.95)/.049);
  for(let i=0;i<=8;i++){
    const slope=(innerHeight*i/8-f.y0)/focal;
    const down=(v.s+v.c*slope)/Math.sqrt(1+slope*slope);
    gradient.addColorStop(i/8,tint(top+(1-top)*tilt*ease01((down-.28)/.56)));
  }
  return gradient;
}

// Use the same outlines as the street builder. Natural Earth describes built
// areas, not municipal jurisdiction. Estimated extents are deliberately dashed.
function drawUrbanAreas(ctx,v,o){
  const f=v.flight,scale=f.scale;
  if(scale<32||scale>2200||v.s<.13||Math.hypot(f.tx,f.ty)>.99)return;
  const group=urbanGroup(f);
  if(!group)return;
  ctx.save();
  ctx.globalAlpha*=ease01((scale-32)/26)*(1-ease01((scale-950)/1250))*ease01((v.s-.13)/.24);
  ctx.font='600 12px Inter, sans-serif';ctx.lineJoin='round';ctx.textAlign='center';
  ctx.textBaseline='middle';
  const labels=[],measured=new Path2D(),estimated=new Path2D();
  const visible=labelArea(innerWidth,innerHeight);
  let budget=2200;
  for(const place of group.candidates){
    const center=mapAnchor(v,place.lat,place.lon);
    if(!center)continue;
    const [x,y]=center,w=innerWidth,h=innerHeight;
    const margin=Math.min(w,Math.max(14,scale*1.35));
    if(x<-margin||y<-margin||x>w+margin||y>h+margin)continue;
    if(o.borders&&budget>0&&!place.interior){
      const shape=place.geometry;
      const path=place.measured?measured:estimated;
      let first=true;
      for(const [u,z,b,a] of shape){
        const p=projectXY(v,u,z,0,b,a,true);
        if(!p){first=true;continue}
        if(first)path.moveTo(...p);else path.lineTo(...p);
        first=false;
      }
      if(!first){
        const [u,z,b,a]=shape[0],p=projectXY(v,u,z,0,b,a,true);
        if(p)path.lineTo(...p);
      }
      budget-=shape.length;
    }
    if(!o.cities||labels.length>15||!visible(x,y))continue;
    const half=ctx.measureText(place.name).width*.5+9;
    if(!visible(x,y,half))continue;
    if(!labels.some(p=>Math.abs(p.y-y)<24&&Math.abs(p.x-x)<half+p.half))
      labels.push({name:place.name,x,y,half});
  }
  if(o.borders){
    const edge=urbanInk(ctx,v,'6,23,37',.58);
    for(const path of [measured,estimated]){
      if(path===estimated)ctx.setLineDash([4,4]);
      ctx.strokeStyle=edge;ctx.lineWidth=2.55;ctx.stroke(path);
      ctx.strokeStyle=path===measured?urbanInk(ctx,v,'184,237,255',1):urbanInk(ctx,v,'211,237,251',.84);
      ctx.lineWidth=1.05;ctx.stroke(path);
    }
    ctx.setLineDash([]);
  }
  ctx.lineWidth=3;ctx.strokeStyle='#142333';ctx.fillStyle='#f0f9ff';
  for(const {name,x,y} of labels){ctx.strokeText(name,x,y);ctx.fillText(name,x,y)}
  ctx.restore();
}

function urbanGroup(f){
  if(CityCatalog.pending)return null;
  const level=Math.min(8,Math.floor(Math.log2(f.scale)));
  const radius=Math.min(540,48000/2**level);
  let group=urbanGroup.cache;
  if(group&&group.level===level&&Math.hypot(group.x-f.tx,group.y-f.ty)*MODEL_RADIUS_KM<radius*.19)return group;
  const [lat,lon]=CityGeo.fromDisk(f.tx,f.ty);
  if(!Number.isFinite(lat+lon)||Math.abs(lat)>84)return null;
  const limit=level<=5?260000:level===6?65000:level===7?18000:4500;
  const points=CityCatalog.near(lat,lon,radius*1.35+40,limit,false,180);
  const candidates=points.sort((a,b)=>b.population-a.population);
  // Keep only the last window. Neighbouring groups share most outlines,
  // while a long flight must not retain an ever-growing path catalogue.
  const previous=group?.shapes,shapes=new Map();
  const surveyed=[];
  for(const place of candidates){
    let shape=previous?.get(place.id);
    if(!shape){
      const path=new Path2D(),geometry=[];
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
      for(const [a,b] of CityGeo.outline(place)){
        const [x,y]=Carto.xy(b,a);
        geometry.push([x,y,b,a]);path.lineTo(x,y);
        left=Math.min(left,x);right=Math.max(right,x);
        top=Math.min(top,y);bottom=Math.max(bottom,y);
      }
      path.closePath();
      shape={geometry,path,left,top,right,bottom};
    }
    shapes.set(place.id,shape);
    place.geometry=shape.geometry;
    if(place.measured)surveyed.push(shape);
  }
  // Point-only suburbs inside a surveyed agglomeration still have names.
  // Never draw an invented boundary over a known one.
  if(surveyed.length){
    const test=urbanGroup.hit??=layer(1,1);
    for(const place of candidates)if(!place.measured){
      const [x,y]=Carto.xy(place.lat,place.lon);
      place.interior=surveyed.some(s=>x>=s.left&&x<=s.right&&y>=s.top&&y<=s.bottom&&
        test.isPointInPath(s.path,x,y));
    }
  }
  return urbanGroup.cache={level,x:f.tx,y:f.ty,radius:radius/MODEL_RADIUS_KM,candidates,shapes};
}


// Project each buffered Shortbread tile through the street camera's own
// coordinate conversion once. Nonzero winding preserves islands even
// where adjoining tiles repeat the same strip along a river.
function waterPath(key,encoded){
  const [tileX,tileY]=key.split('/').map(Number);
  const bytes=atob(encoded),path=new Path2D();
  let i=0,left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  function read(){
    let n=0;
    for(let shift=0;shift<=28&&i<bytes.length;shift+=7){
      const b=bytes.charCodeAt(i++);
      n|=(b&127)<<shift;
      if(b<128)return n>>>0;
    }
    throw Error('Invalid water data');
  }
  function delta(){const n=read();return (n>>>1)^-(n&1)}
  while(i<bytes.length){
    const count=read();
    if(count<3||count>(bytes.length-i)/2)throw Error('Invalid shoreline');
    let u=tileX*4096,v=tileY*4096;
    for(let j=0;j<count;j++){
      u+=delta();v+=delta();
      const [x,y]=Carto.xy(...CityGeo.geo(u/128,v/128));
      if(!j)path.moveTo(x,y);else path.lineTo(x,y);
      left=Math.min(x,left);right=Math.max(x,right);
      top=Math.min(y,top);bottom=Math.max(y,bottom);
    }
    path.closePath();
  }
  return {path,left,right,top,bottom};
}

// R holds settlement coverage, G holds fresh water. Reuse the same texture
// unit on 16-sampler GPUs and refine its footprint without re-querying cities.
const urbanCoverage=(()=>{
  let paint,last,texture,data,request,regional,wet=false,cx,cy,radius,attempts=0;
  const frame=new Float32Array(4),size=768,tiles=[];
  // The destination is known before the city catalogue or the fine
  // mosaics arrive. Only a flight near a bundled city needs the file.
  function prefetch(x,y,margin=0){
    if(globalThis.cityWater||request)return;
    if(!CityGeo.samples?.some(([,,lat,lon])=>{
      const [a,b]=Carto.xy(lat,lon);
      return Math.hypot(x-a,y-b)<margin+180/MODEL_RADIUS_KM;
    }))return;
    attempts++;
    request=atlasScript('water-data.js').then(()=>{dirty=true}).catch(error=>{
      if(attempts<2)setTimeout(()=>{request=null;last=null;dirty=true},1500);
      else console.warn('Regional water unavailable',error);
    });
  }
  function prepareWater(group){
    data=globalThis.cityWater;
    if(!data)return prefetch(group.x,group.y,group.radius*1.5);
    if(!tiles.length)for(const key of Object.keys(data)){
      if(!data[key])continue;
      const [u,v]=key.split('/').map(n=>(Number(n)+.5)*32);
      const [x,y]=Carto.xy(...CityGeo.geo(u,v));
      tiles.push({key,x,y});
    }
  }
  function draw(gl,map,f,o){
    frame[3]=0;draw.water=false;
    if(!o.districts||f.scale<32||f.scale>36000||Math.hypot(f.tx,f.ty)>.99)return frame;
    const group=urbanGroup(f);
    if(!group)return frame;
    const refresh=group!==last||data!==globalThis.cityWater;
    if(refresh){
      prepareWater(group);
      regional=tiles.some(t=>Math.hypot(t.x-group.x,t.y-group.y)<group.radius*1.5+85/MODEL_RADIUS_KM);
    }
    // Half-octaves bound shoreline blur. Outside the regional coverage
    // retain the large settlement window even when moving at street scale.
    if(!regional&&!group.candidates.length){last=group;return frame}
    const level=Math.floor(2*Math.log2(f.scale))*.5;
    const range=regional?Math.min(group.radius,Math.max(6,25000/2**level)/MODEL_RADIUS_KM):group.radius;
    if(refresh||map!==texture||radius!==range||Math.hypot(cx-f.tx,cy-f.ty)>range*.24){
      const step=2*range/size;
      cx=Math.round(f.tx/step)*step;cy=Math.round(f.ty/step)*step;radius=range;
      const span=.5/radius;
      const visible=t=>t.right>=cx-radius&&t.left<=cx+radius&&t.bottom>=cy-radius&&t.top<=cy+radius;
      const g=paint??=layer(size,size);
      g.resetTransform();g.fillStyle='black';g.fillRect(0,0,size,size);
      g.setTransform(size*span,0,0,size*span,size*(.5-cx*span),size*(.5-cy*span));
      for(const place of group.candidates){
        if(place.interior)continue;
        g.fillStyle=place.measured?'#f00':'#a00';g.fill(group.shapes.get(place.id).path);
      }
      wet=false;
      g.fillStyle='#0f0';
      if(regional)for(const tile of tiles){
        if(Math.hypot(cx-tile.x,cy-tile.y)>radius*1.5+85/MODEL_RADIUS_KM)continue;
        if(tile.shape===undefined){
          try{tile.shape=waterPath(tile.key,data[tile.key])}
          catch(error){tile.shape=null;console.warn('Invalid water tile',tile.key,error)}
        }
        if(tile.shape&&visible(tile.shape)){g.fill(tile.shape.path);wet=true}
      }
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D,map);
      if(map!==texture)gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,gl.RG,gl.UNSIGNED_BYTE,g.canvas);
      else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RG,gl.UNSIGNED_BYTE,g.canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      last=group;texture=map;
    }
    if(!wet&&!group.candidates.length)return frame;
    frame[0]=cx;frame[1]=cy;frame[2]=.5/radius;
    frame[3]=ease01((f.scale-32)/52)*(1-ease01((f.scale-23000)/13000));
    draw.water=wet&&frame[3]>.01;
    return frame;
  }
  draw.prefetch=prefetch;
  return draw;
})();
