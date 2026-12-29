'use strict';
// Tile indices are defined in the same square as the polar disk.
// The two finer scales cover the central 1/8 of its width and height.
const ATLAS_TILES = {
  size:512, pad:2, max:7, ext:'webp', base:'terrain/', sidecars:true,
  coverage:{6:[28,28,36,36],7:[56,56,72,72]}, embedded:null
};

// A new tile only changes its footprint (including the filter overlap).
// The WebGL mosaic is axis-aligned even when the camera rotates.
function tileRegion(changes,v,width,height){
  let x=width,y=height,right=0,bottom=0;
  for(const tile of changes){
    const r=v.r*tile.factor,side=2*r/2**tile.z;
    const a=v.x-r+tile.x*side,b=v.y-r+tile.y*side;
    x=Math.min(x,Math.floor(a)-4);y=Math.min(y,Math.floor(b)-4);
    right=Math.max(right,Math.ceil(a+side)+4);bottom=Math.max(bottom,Math.ceil(b+side)+4);
  }
  x=Math.max(0,x);y=Math.max(0,y);
  const w=Math.min(width,right)-x,h=Math.min(height,bottom)-y;
  return w>0&&h>0&&w*h<.68*width*height ? {x,y,w,h}:null;
}

// The portable build uses the same visibility limits to omit unused levels.
function outerTiles(ratio,span){
  return [
    {prefix:'ring/',max:4,coverage:null,inner:ratio-.003,hole:ratio-.012,residentLevel:0},
    {prefix:'hive/',max:4,coverage:null,inner:.991/span,hole:.97/span,residentLevel:2}
  ];
}
if(typeof module!=='undefined')module.exports=outerTiles;

function createAtlas(invalidate){
  let changed=true, key='',visible=false,ringVisible=false,hiveVisible=false;
  let changes=null;
  function refresh(tile){
    if(tile&&changes){
      const factor=tile.id.startsWith('ring/')?1/OUTER_RATIO:tile.id.startsWith('hive/')?Hive.span/OUTER_RATIO:1;
      changes.push({...tile,factor});
    }else changes=null;
    changed=true;invalidate();
  }
  const pyramid=createPyramid(refresh);
  const [ring,hive]=outerTiles(OUTER_RATIO,Hive.span).map(options=>createPyramid(refresh,options));
  // Let the browser keep the mosaic on the GPU for direct canvas uploads.
  // The fleet samples the shared shoreline without a canvas readback.
  const buffer=layer(1,1);
  buffer.canvas.addEventListener('contextrestored',()=>refresh());
  let destination='',anchor=null,ink=null,inkKey='';
  // An incoming ground tile cannot change the shoreline glow or borders.
  // Rasterize them once per small, axis-aligned atlas window. Keeping the
  // blur and path tessellation off the GPU avoids blocking the next frame.
  function chartInk(id,v,width,height,islands,contour,gpu,region){
    if(!islands&&!contour)return;
    // At most one 4 MiB layer. Larger maps and the perspective fallback
    // keep the clipped vector pass on their original drawing surface.
    let ctx=buffer;
    if(gpu&&width<=1024&&v.r<=2304){
      if(!ink||ink.canvas.width!==width||ink.canvas.height!==height){
        ink=layer(width,height,true);
        inkKey='';
        ink?.canvas.addEventListener('contextrestored',()=>{inkKey='';refresh()});
      }
      if(ink&&!ink.isContextLost?.()){
        if(inkKey===id){
          if(contour&&!countryLines.version)prepareCountryPaths();
          buffer.drawImage(ink.canvas,0,0);
          return;
        }
        ink.clearRect(0,0,width,height);
        ctx=ink;
      }
    }
    if(islands)paintRareIslands(ctx,v);
    if(contour)countryLines(ctx,v,width,height,ctx===buffer?region:null);
    if(ctx===ink){inkKey=id;buffer.drawImage(ink.canvas,0,0)}
  }
  function prefetch(v){
    const f=v?.flight;
    if(!v||!v.adjusted||Math.hypot(f.tx,f.ty)>.87||f.scale<1){
      if(destination){destination='';pyramid.prefetch(null,null)}
      return;
    }
    // Use the exact quantization of the settled view, not the transient
    // lower-resolution flight canvas. Only the four central tiles are queued.
    const size=navigator.deviceMemory<=4||innerWidth<700?1280:1792;
    const limit=Math.hypot(f.tx,f.ty)<.14?32768:8192;
    const r=Math.min(limit,Math.max(256,Math.pow(2,Math.round(Math.log2(v.r)*3)/3)));
    const x=size/2-Math.round(f.tx*r/128)*128,y=size/2-Math.round(f.ty*r/128)*128;
    const next=[size,r,x,y].join('/');
    if(destination===next)return;
    destination=next;
    const target={canvas:{width:size,height:size},getTransform:()=>({a:1})};
    pyramid.prefetch(target,{x,y,r,s:1,a:0});
  }
  function clear(){
    pyramid.clear();ring.clear();hive.clear();
    buffer.canvas.width=buffer.canvas.height=1;
    destination=key=inkKey='';ink=null;visible=ringVisible=hiveVisible=false;
    changes=null;changed=true;anchor=null;
  }
  function update(v,enabled,earth,renderer,extraIslands,ringView,borders,gpu,neighbors,moving=false,resident=false){
    // A tile is located in the map plane, independently of camera rotation.
    // Quantise the origin so small pans never re-upload a full texture.
    const size=navigator.deviceMemory<=4||innerWidth<700?1280:1792;
    // Sample for the active flight buffer with headroom for cached zoom levels.
    const density=gpu&&moving?Math.min(1,Math.max(.5625,1.20*earth.width/innerWidth)):1;
    // Reserve room for rotation and panning without uploading a 1.8k
    // square into a much smaller flight buffer at each zoom step.
    const span=gpu&&moving?Math.max(768,Math.hypot(earth.width,earth.height)*1.12):size;
    const target=Math.ceil(Math.min(size*density,span)/64)*64;
    let width=gpu?target:earth.width,height=gpu?target:earth.height;
    const f=v.flight,distance=Math.hypot(f.tx,f.ty)*OUTER_RATIO;
    const islands=extraIslands&&distance<1.1;
    const showBorders=gpu&&borders&&distance<.65&&v.flight.scale<150;
    const borderRadius=1060;
    let contour=showBorders&&v.r>borderRadius;
    // Centre the tile window on the same inverse lookup as the shader.
    // The guard band is in texture coordinates, independent of render scale.
    const sample=gpu&&enabled&&distance>.835*OUTER_RATIO&&distance<1?
      Hive.chartRadius(f.tx,f.ty,distance,true)/distance:1;
    if(!moving||!gpu||!enabled)anchor=null;
    const inside=anchor&&Math.max(Math.abs(anchor.dx-f.tx*sample*anchor.r),
      Math.abs(anchor.dy-f.ty*sample*anchor.r))<(resident?Math.min(target,anchor.width):target)*.14;
    if(resident){
      // Reuse a matching window during gestures without fetching tiles.
      // Leave pending tile notifications intact for the settled frame.
      if(inside&&visible&&neighbors&&ringVisible===!!ringView&&
        hiveVisible===(v.r/OUTER_RATIO>140)&&anchor.islands===islands&&
        !anchor.contour&&!contour&&v.r/anchor.radius>.61&&v.r/anchor.radius<1.53)
        return buffer.canvas;
      enabled=false;anchor=null;
    }
    // Below a quarter of a cell per viewport the resident overview already
    // exceeds screen resolution. Do not fetch or retain distant tiles.
    const useHive=enabled&&neighbors&&v.r*density/OUTER_RATIO>140;
    if(hiveVisible&&!useHive)hive.clear();
    hiveVisible=useHive;
    if(gpu&&enabled){
      const limit=neighbors&&distance>1.3?512:Math.hypot(f.tx,f.ty)<.14?32768:8192;
      const divisions=moving?1:3;
      const minimum=neighbors?(useHive?64:48):ringView?160:256;
      let full=Math.min(limit,Math.max(minimum,
        Math.pow(2,Math.round(Math.log2(v.r)*divisions)/divisions)));
      // Avoid repeatedly crossing the same zoom or pan boundary on reversal.
      // Keep the focus inside the central tile window. At rest use the exact
      // same fine grid as prefetch, independent of how we got here.
      if(anchor?.limit===limit&&anchor.minimum===minimum&&v.r/anchor.full>.61&&v.r/anchor.full<1.53)full=anchor.full;
      const ratio=Math.min(1,Math.ceil(size*density/64)*64/size);
      let r=full*ratio;
      // Reuse the settled texture on a new drag. Keep the same guard band
      // as a moving window and never reuse a coarser level than requested.
      const keep=inside&&anchor.settled&&anchor.width>=target&&anchor.full>=minimum&&
        anchor.full<=limit&&anchor.r>=r&&anchor.r<=r*2.35;
      if(keep){width=height=anchor.width;r=full=anchor.r}
      const pinned=inside&&anchor.r===r;
      const dx=pinned?anchor.dx:Math.round(f.tx*sample*full/128)*128*ratio;
      const dy=pinned?anchor.dy:Math.round(f.ty*sample*full/128)*128*ratio;
      // Tighten the texture around the *entire* visible chart at low zoom.
      // Keep r, tile density, seam padding and the outer 10.5% blend unchanged.
      if(!useHive){
        const extent=r/(ringView?OUTER_RATIO:1)+Math.max(Math.abs(dx),Math.abs(dy))+4;
        if(extent<.39*512)width=height=512;
        else if(width>1024&&extent<.39*1024)width=height=1024;
      }
      // Borders are baked into the tile window. A small zoom reversal
      // should not strip and then upload the same window a second time.
      // Retain existing ink only on an unchanged window, never on release
      // or after an explicit toggle, and for at most a 20% zoom-out.
      if(showBorders&&moving&&pinned&&anchor.contour&&anchor.width===width&&v.r>borderRadius*.8)contour=true;
      anchor={r,dx,dy,limit,minimum,full,width,contour,islands,radius:v.r,settled:!moving||keep};
      const x=width/2-dx,y=height/2-dy;
      v={x,y,r,a:0,s:1,c:0,adjusted:true};
      if(ringView)ringView={...v,r:r/OUTER_RATIO};
    }
    if(ringVisible&&(!enabled||!ringView))ring.clear();
    ringVisible=!!(enabled&&ringView);
    if(!enabled){
      if(visible){
        pyramid.clear();renderer.setAtlas?.(null);key=destination='';
        ink=null;inkKey='';
        buffer.canvas.width=buffer.canvas.height=1;
      }
      visible=false;
      return null;
    }
    visible=true;
    const id=[contour,contour&&countryLines.version,islands,v.x,v.y,v.r,v.a,v.s,ringVisible,hiveVisible,
      ringView?.x,ringView?.y,ringView?.r,ringView?.a,ringView?.s,
      width,height,gpu?0:innerWidth,gpu?0:innerHeight].join('/');
    if(!changed&&id===key)return buffer.canvas;
    const region=gpu&&id===key&&changes?.length?tileRegion(changes,v,width,height):null;
    key=id;changed=false;changes=[];
    const canvas=buffer.canvas;
    if(canvas.width!==width||canvas.height!==height){
      canvas.width=width;canvas.height=height;
    }
    buffer.setTransform(1,0,0,1,0,0);
    if(region){
      buffer.save();buffer.beginPath();buffer.rect(region.x,region.y,region.w,region.h);buffer.clip();
    }
    buffer.clearRect(0,0,canvas.width,canvas.height);
    let output=v;
    if(!gpu){
      const rx=canvas.width/innerWidth,ry=canvas.height/innerHeight;
      buffer.scale(rx,ry);
      // On the CPU the mosaic is already projected into the viewport.
      // Keep the source below the camera inside the fetched tile window.
      if(distance>.835*OUTER_RATIO&&distance<1&&v.r>.5*Math.min(innerWidth,innerHeight)){
        const {tx,ty,x0,y0}=v.flight,k=Hive.chartRadius(tx,ty,distance,true)/distance-1;
        const shiftX=Math.round((v.x-x0)*k*rx),shiftY=Math.round((v.y-y0)*k*ry);
        const x=v.x+shiftX/rx,y=v.y+shiftY/ry;
        output={...v,shiftX,shiftY};
        v={...v,x,y};
        if(ringView)ringView={...ringView,x,y};
      }
    }
    // Let the central coast cover the shared ice strip.
    if(ringVisible){
      ring.draw(buffer,ringView,region);
      if(!gpu){
        // Blend streamed tiles into the larger overview before drawing
        // the cloud veil. The tile coverage circle must never be visible.
        const {x,y,r,s}=ringView;
        buffer.save();
        buffer.translate(x,y);buffer.scale(r,r*s);
        const {start,end}=Hive.ringBlend;
        const fade=buffer.createRadialGradient(0,0,start,0,0,end);
        // Approximate WebGL smoothstep in the same source coordinates.
        for(let i=0;i<=8;i++){
          const t=i/8;
          fade.addColorStop(t,'rgba(0,0,0,'+(1-t*t*(3-2*t))+')');
        }
        buffer.fillStyle=fade;buffer.globalCompositeOperation='destination-in';
        buffer.fillRect(-1.01,-1.01,2.02,2.02);
        buffer.restore();
      }
    }
    if(hiveVisible){
      // GL masks neighbour tiles with the cell material. In Canvas they
      // share one buffer with the chart, so clip to the actual divide.
      if(!gpu){
        const radius=v.r/OUTER_RATIO,c=Math.cos(v.a),s=Math.sin(v.a);
        buffer.save();buffer.beginPath();
        buffer.rect(0,0,innerWidth,innerHeight);
        for(const [i,[x,y]] of Hive.cells[0].edge.entries()){
          const u=v.x+radius*(x*c-y*s),w=v.y+radius*v.s*(x*s+y*c);
          if(i)buffer.lineTo(u,w);else buffer.moveTo(u,w);
        }
        buffer.closePath();buffer.clip('evenodd');
      }
      hive.draw(buffer,{...v,r:v.r*Hive.span/OUTER_RATIO},region);
      if(!gpu)buffer.restore();
    }
    pyramid.draw(buffer,v,region);
    chartInk(id,v,width,height,islands,contour,gpu,region);
    if(region)buffer.restore();
    renderer.setAtlas?.(canvas,output,region);
    return canvas;
  }
  function status(){
    const a=pyramid.status();
    for(const p of [ringVisible&&ring,hiveVisible&&hive]){
      if(!p)continue;
      const b=p.status();
      a.level=Math.max(a.level,b.level);a.loaded+=b.loaded;
      a.total+=b.total;a.errors+=b.errors;
    }
    return a;
  }
  function retry(){
    pyramid.retry();
    if(ringVisible)ring.retry();
    if(hiveVisible)hive.retry();
    refresh();
  }
  return {update,status,retry,prefetch,clear};
}
