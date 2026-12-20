'use strict';
// Four neighbouring 10° squares cover the line of sight. A single upload
// across both seams keeps bilinear filtering continuous, even at ±180°.
function elevationPatch(renderer,refresh){
  let pending=[],key='',patch=null,failed='',target=null,prepared=null,visible='';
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
    if(scale<minScale||Math.hypot(tx,ty)>.87)return null;
    const lat=Carto.latitude(Math.hypot(tx,ty));
    const lon=Carto.inverse(lat,Math.atan2(tx,ty)/RAD);
    const x=Math.round(18+lon/10)-1,y=clamp(Math.round(9-lat/10)-1,0,16);
    return {x,y,id:x+'/'+y};
  }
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
    const here=region(v,target?4:12);
    visible=here?.id||'';
    if(!here){
      const changed=!!patch;
      if(changed){renderer.setHeight();patch=null}
      if(!target){if(key)abort();prepared=null;failed=''}
      return changed;
    }
    // A country jump can cross several unrelated tiles at high speed. Keep
    // the old patch until clear and upload the new one only at its location.
    if(target&&visible!==target.id)return;
    if(prepared?.id===visible){
      patch=prepared;prepared=null;
      renderer.setHeight(patch.red,patch.x/36,patch.y/18);
      return true;
    }
    if(key&&key!==visible)abort();
    prepare(here);
  }
  function dispose(){
    abort();buffer.canvas.width=buffer.canvas.height=1;
    target=patch=prepared=null;failed=visible='';
  }
  function sample(lon,lat,coarse){
    if(!patch)return coarse;
    const u=((lon+180)/10-patch.x+36)%36*.5,v=(9-lat/10-patch.y)*.5;
    const edge=Math.min(u,v,1-u,1-v);
    if(edge<=.01)return coarse;
    const x=1200*u-.5,y=1200*v-.5,k=((y|0)*1200+(x|0))*4,t=x%1,s=y%1,a=patch.red;
    const detail=((a[k]*(1-t)+a[k+1]*t)*(1-s)+(a[k+2]*(1-t)+a[k+3]*t)*s)/255;
    return coarse+(detail-coarse)*ease01((edge-.01)/.11);
  }
  return {update,sample,prefetch,dispose,failed:()=>!!failed&&failed===visible,
    loading:()=>!!key&&key===visible,retry(){failed='';refresh()}};
}
