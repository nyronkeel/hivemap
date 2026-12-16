'use strict';
// Keep one transparent bitmap in CSS-pixel coordinates. An animation of
// the lighting, clock or clouds never invalidates the vector cartography.
function drawCountries(ctx,v,o,highlight){
  if(!(o.borders||o.names)||(!v.adjusted||v.r<=1000&&!highlight||v.flight.scale>150)){
    const old=drawCountries.cache;
    if(old){old.ctx.canvas.width=1;drawCountries.cache=null}
    return;
  }
  const width=innerWidth,height=innerHeight;
  const dpr=Math.min(Math.abs(ctx.getTransform().a)||1,Math.sqrt(2350000/(width*height)));
  const w=Math.max(1,Math.round(width*dpr)),h=Math.max(1,Math.round(height*dpr));
  const t=highlight?1:Math.min(1,(v.r-1000)/350);
  if(gpu&&o.moving){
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
      try{
        const res=await fetch('terrain/base/lines.bin',{signal:AbortSignal.timeout(9000)});
        if(res.ok)return await res.arrayBuffer();
        await res.body?.cancel();
      }catch{ /* The local sidecar also works on hosts that block .bin. */ }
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
countryLines.version=0;
function countryLines(g,v,width,height){
  if(!countryData){prepareCountryPaths();return}
  const {ints,values,offset,borders,count,paths}=countryData;
  // Transform the viewport into map coordinates for a conservative bounds
  // check, including the rotated 2D view. Pad by the widest stroke.
  const cos=Math.cos(v.a),sin=Math.sin(v.a),sy=Math.max(v.s,1e-6);
  const x=(width*.5-v.x)/v.r,y=(height*.5-v.y)/(v.r*sy);
  const cx=x*cos+y*sin,cy=y*cos-x*sin;
  const dx=(width*.5+2)/v.r,dy=(height*.5+2)/(v.r*sy);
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
      let path=paths[k];
      if(!path){
        path=paths[k]=new Path2D();
        const first=offset+2*ints[i],last=first+2*ints[i+1];
        path.moveTo(values[first],values[first+1]);
        for(let p=first+2;p<last;p+=2)path.lineTo(values[p],values[p+1]);
      }
      visible.push(path);
    }
    if(!id){g.strokeStyle='rgba(2,14,30,.63)';g.lineWidth=2.15/v.r;for(const path of visible)g.stroke(path)}
    g.strokeStyle=id?'rgba(152,238,246,.33)':'rgba(248,246,224,.9)';
    g.lineWidth=(id?.72:1)/v.r;for(const path of visible)g.stroke(path);
  }
  g.restore();
}

function countryLabels(g,v,width,height,o,highlight){
  const mobile=width<=770&&height>550,short=height<=550;
  const top=short?54:mobile?136:84,bottom=height-(short?65:mobile?215:116);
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
    if(x<0||x>width||y<top||y>bottom)return;
    const q=project(v,n.lat+.05,n.lon);
    if(!q||!Number.isFinite(q[0]+q[1]))return;
    const span=n.span*Math.hypot(q[0]-x,q[1]-y)*20;
    if(!selected&&span<31)return;
    const size=selected?16:span>220?15:span>90?13:12;
    g.font=(selected?'720 ':'590 ')+size+'px Inter, sans-serif';
    const half=g.measureText(n.name).width*.5+7;
    if(x<half||x>width-half||(!selected&&span<half*1.1))return;
    if(!mobile&&y>height*.48-183&&y<height*.48+183&&(x-half<92||x+half>width-98))return;

    if(mobile&&y<194&&(x-half<77||x+half>width-165))return;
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
