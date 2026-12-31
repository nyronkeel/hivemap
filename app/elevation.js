'use strict';
// Four neighbouring 10° squares cover the line of sight. A single upload
// across both seams keeps bilinear filtering continuous, even at ±180°.
function elevationPatch(renderer,refresh){
  let pending=[],key='',patch=null,failed='',target=null,prepared=null,visible='';
  const fadeMs=360;
  let weight=0,fadeFrame=0,shiftX=0,shiftY=0;
  const {base,embedded}=ATLAS_TILES;
  const buffer=layer(1,1,true);
  // A single readback touches 1.44 MB of RGBA data. Don't pack four of
  // them in one burst between camera frames. Nested idle requests run in
  // separate idle periods; the timeout guarantees progress on a busy GPU.
  const idle=typeof requestIdleCallback==='function'&&typeof cancelIdleCallback==='function';
  const ready=[];
  let scheduled=null;
  function schedule(){
    if(scheduled!==null||!ready.length)return;
    scheduled=idle?requestIdleCallback(pack,{timeout:85}):setTimeout(pack,8);
  }
  function pack(){
    scheduled=null;
    ready.shift()?.();
    schedule();
  }
  function abort(){
    if(scheduled!==null){
      if(idle)cancelIdleCallback(scheduled);
      else clearTimeout(scheduled);
      scheduled=null;
    }
    ready.length=0;
    for(const {script,img} of pending){
      if(script){script.onload=script.onerror=script.atlasTile=null;script.remove()}
      img.onload=img.onerror=null;img.removeAttribute('src');
    }
    pending=[];key='';
  }
  function region(v,minScale){
    if(!v?.adjusted)return null;
    const {tx,ty,scale}=v.flight;
    if(scale<minScale)return null;
    const r=Carto.chartRadius(tx,ty,Math.hypot(tx,ty),true);
    if(r>.87)return null;
    const lat=Carto.latitude(r);
    const lon=Carto.inverse(lat,Math.atan2(tx,ty)/RAD);
    // Both sides of the date line address the same 35/0 column pair.
    const x=(Math.round(18+lon/10)+35)%36,y=clamp(Math.round(9-lat/10)-1,0,16);
    return {x,y,id:x+'/'+y,lon,lat};
  }
  // Narrow the outgoing side to the shared 10° strip before changing
  // windows. Pause there across the boundary, then open the incoming side.
  const shift=d=>Math.sign(d)*.5*ease01((Math.abs(d)-.08)/.14);
  const edge=(x,s)=>Math.min(x-Math.max(s,0),1-x+Math.min(s,0));
  const support=(u,v)=>ease01((Math.min(edge(u,shiftX),edge(v,shiftY))-.01)/.11);
  function prepare({x,y,id}){
    if(id===key||id===failed||id===prepared?.id||id===patch?.id)return;
    abort();prepared=null;key=id;failed='';
    // Each texel stores a complete 2x2 neighbourhood in RGBA order.
    // The four quadrants may arrive in any order. Each source sample
    // writes its own channel across seams, without a second packing pass.
    // Append the coast to the DEM upload. Share the existing sampler and
    // spread the row packing across the same four idle jobs as the relief.
    const coast=typeof CityCoast!=='undefined'&&CityCoast.available;
    const stride=1200*4,red=new Uint8Array((coast?1300:1200)*stride);
    const mask=coast&&red.subarray(1200*stride);
    let loaded=0;
    function failure(){
      if(key!==id)return;
      abort();buffer.canvas.width=1;failed=id;refresh();
    }
    for(let i=0;i<4;i++){
      const path='height/'+((x+(i%2)+36)%36)+'/'+(y+(i>>1));
      const img=new Image(),job={img};pending.push(job);img.decoding='async';
      img.onerror=()=>{if(pending[i]===job)failure()};
      function read(){
        if(id!==key||pending[i]!==job)return;
        // Read one quadrant at a time. Only the single height channel stays
        // resident. No full-size RGBA mosaic or second copy is retained.
        if(buffer.canvas.width!==600)buffer.canvas.width=buffer.canvas.height=600;
        buffer.drawImage(img,0,0);
        const data=buffer.getImageData(0,0,600,600).data;
        const offset=(i%2)*600+(i>>1)*720000;
        for(let row=0,p=0;row<600;row++){
          const start=offset+row*1200;
          for(let col=0,j=start*4;col<600;col++,j+=4,p+=4){
            const h=data[p];
            red[j]=h;
            if(col||i%2)red[j-3]=h;
            if(row||i>=2){
              red[j-stride+2]=h;
              if(col||i%2)red[j-stride-1]=h;
            }
          }
        }
        if(mask)CityCoast.pack(mask,x,y,i*300,(i+1)*300);
        img.onload=img.onerror=null;img.removeAttribute('src');
        if(++loaded!==4)return;
        prepared={id,red,x,y};abort();buffer.canvas.width=1;refresh();
      }
      function enqueue(){
        if(id!==key||pending[i]!==job)return;
        if(img.naturalWidth!==600||img.naturalHeight!==600)return failure();
        ready.push(read);schedule();
      }
      img.onload=()=>{
        if(pending[i]!==job)return;
        img.onload=null;
        if(img.decode)img.decode().then(enqueue,enqueue);
        else enqueue();
      };
      if(embedded){
        const data=embedded[path];
        if(!data){failure();return}
        img.src=data;
      }
      else if(location.protocol==='file:'){
        const script=job.script=document.createElement('script');
        let received=false;
        script.atlasTile=(name,url)=>{
          if(name!==path||id!==key||received||!url.startsWith('data:image/webp;base64,'))return;
          received=true;img.src=url;
        };
        script.onload=()=>{if(!received)failure()};
        script.src=base+path+'.js';script.onerror=failure;
        document.head.appendChild(script);
      }else img.src=base+path+'.webp';
    }
  }
  function prefetch(v,current){
    const next=region(v,4);
    if(next?.id===target?.id)return;
    // At touchdown the visible update takes ownership of pending reads.
    if(!next&&target.id===region(current,12)?.id){target=null;return}
    if(key&&key!==next?.id)abort();
    if(prepared?.id!==next?.id)prepared=null;
    target=next;failed='';
    if(target)prepare(target);
  }
  function update(v){
    // Keep an existing buffer during small reversals at the zoom boundary,
    // without starting new tile downloads below the visible range.
    const here=region(v,target?4:(patch||key)?10:12);
    visible=here?.id||'';
    if(!here){
      const changed=!!patch;
      if(changed){renderer.setHeight();patch=null;weight=0}
      if(!target){if(key)abort();prepared=null;failed=''}
      return changed;
    }
    // A country jump can cross several unrelated tiles at high speed. Keep
    // the old patch until clear and upload the new one only at its location.
    let uploaded=false;
    const now=performance.now();
    if(target?visible===target.id:v.flight.scale>=12){
      if(prepared?.id===visible){
        // Carry over exactly the coverage at the target. An ordinary pan
        // stays at full detail. A fast jump can bypass the overlap entirely.
        prepared.from=patch?patch.detail*support(
          ((here.lon+180)/10-patch.x+36)%36*.5,(9-here.lat/10-patch.y)*.5):0;
        prepared.age=prepared.from===1?fadeMs:0;
        prepared.stamp=now;
        patch=prepared;prepared=null;
        renderer.setHeight(patch.red,patch.x/36,patch.y/18);
        uploaded=true;
      }else{
        if(key&&key!==visible)abort();
        prepare(here);
      }
    }
    if(!patch)return;
    // Cross the zoom boundary in both directions. Bound the first reveal
    // of late data too, including after a long, blocked animation frame.
    patch.age=Math.min(fadeMs,patch.age+Math.min(60,now-patch.stamp));
    patch.stamp=now;
    patch.detail=patch.from+(1-patch.from)*ease01(patch.age/fadeMs);
    const zoom=ease01((v.flight.scale-12)/6);
    if(zoom&&patch.age<fadeMs&&!fadeFrame)fadeFrame=requestAnimationFrame(()=>{fadeFrame=0;refresh()});
    const next=zoom*patch.detail;
    // Measure the shortest signed distance from the window centre. An
    // unsigned tile address wraps to the east just beyond the west edge.
    const dx=(here.lon+180)/10-(patch.x+1);
    const x=shift((dx-36*Math.round(dx/36))*.5);
    const y=shift((9-here.lat/10-patch.y)*.5-.5);
    if(!uploaded&&weight===next&&x===shiftX&&y===shiftY)return;
    weight=next;shiftX=x;shiftY=y;
    renderer.setHeightBlend(weight,x,y);
    return true;
  }
  function dispose(){
    if(fadeFrame)cancelAnimationFrame(fadeFrame);
    fadeFrame=0;
    abort();buffer.canvas.width=buffer.canvas.height=1;
    target=patch=prepared=null;failed=visible='';
  }
  // Cached street relief uses a settled source, never an intermediate
  // animation frame or the moving edge of the current view.
  function reliefSource(){return weight===1&&patch?patch.id:''}
  function sample(lon,lat,coarse,source){
    if(!patch||!weight||source!==undefined&&source!==patch.id)return coarse;
    const u=((lon+180)/10-patch.x+36)%36*.5,v=(9-lat/10-patch.y)*.5;
    const edge=source===undefined?weight*support(u,v):ease01((Math.min(u,v,1-u,1-v)-.01)/.11);
    if(!edge)return coarse;
    const x=1200*u-.5,y=1200*v-.5,k=((y|0)*1200+(x|0))*4,t=x%1,s=y%1,a=patch.red;
    const detail=((a[k]*(1-t)+a[k+1]*t)*(1-s)+(a[k+2]*(1-t)+a[k+3]*t)*s)/255;
    return coarse+(detail-coarse)*edge;
  }
  return {update,sample,reliefSource,prefetch,dispose,failed:()=>!!failed&&failed===visible,
    loading:()=>!!key&&key===visible||!!fadeFrame&&patch?.id===visible,retry(){failed='';refresh()}};
}
